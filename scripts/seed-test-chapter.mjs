#!/usr/bin/env node
/**
 * Local-only test data: one fake Greek chapter, one fake sports team and one
 * fake student club, with one test login for every role each kind of group
 * uses (owner plus the roles in GREEK_ROLES / SPORTS_ROLES in lib/permissions.ts).
 *
 * Usage, against a local Supabase started with `supabase start`:
 *
 *   SEED_TEST_PASSWORD=<at least 12 characters> node scripts/seed-test-chapter.mjs --local
 *
 * Config comes from SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and
 * SUPABASE_SERVICE_ROLE_KEY when set, otherwise from `supabase status -o json`.
 * This script never reads .env files.
 *
 * Safety, in order:
 *  1. Guards (`findSeedTargetProblems`): the --local flag, a bare loopback
 *     origin such as http://127.0.0.1:54321 (no path, query, fragment or
 *     credentials), no production or Vercel settings, no hosted key.
 *     New-style `sb_secret_` keys carry no project ref, so for those the
 *     loopback check is the guard that keeps a hosted project out.
 *  2. Every request goes through `createGuardedFetch`: it only calls the
 *     validated origin and refuses any redirect.
 *     An existing seed group must hold only marked seed logins.
 *  3. Preflight (`findAccountOwnershipProblems`): every existing login with a
 *     seed email must carry this script's ownership mark, which only a service
 *     key can set. Any other match stops the run before the first write.
 *  4. Output names only the validated origin; errors pass through
 *     `sanitizeErrorMessage` first.
 *
 * Add --full for the browser tests: 148 people, two semesters of dues, 100
 * events and a second chapter (scripts/seed-full-chapter.mjs).
 *
 * Safe to run twice: it finds its own groups and logins and updates them in
 * place. It never deletes anything.
 */

import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { extraMembers, FULL_FLAG, SECOND_CHAPTER, secondChapterLogins, seedFullChapter } from "./seed-full-chapter.mjs";

export const PRODUCTION_PROJECT_REF = "giwnjysprfizhspzfakz";
export const LOCAL_FLAG = "--local";
export const SEED_EMAIL_DOMAIN = "example.test";
/** Stored in app_metadata, which only a service key can write. */
export const SEED_OWNER_MARK = "touseos-seed-test-chapter";
const MIN_PASSWORD_LENGTH = 12;

// Node keeps the brackets on IPv6 hosts, so loopback IPv6 is "[::1]".
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// Kept in step with GREEK_ROLES and SPORTS_ROLES in lib/permissions.ts
// (checked by tests/unit/19-seed-guards.test.ts). Every group also gets an
// owner, because a group always has one (app/api/onboarding/create-org).
export const GREEK_ROLE_KEYS = [
  "owner", "president", "vice_president", "treasurer", "secretary",
  "social_chair", "recruitment_chair", "risk_manager", "philanthropy_chair",
  "alumni_chair", "nme_chair", "standards_chair", "pr_chair",
  "advisor", "general_member", "alumni", "parent", "university_admin",
];

export const SPORTS_ROLE_KEYS = [
  "captain", "co_captain", "coach", "treasurer", "travel_coordinator",
  "equipment_manager", "safety_officer", "tryout_coordinator", "player",
  "alumni", "parent", "campus_rec_admin",
];

/** Student clubs have no role list of their own in the app; they use the chapter list. */
export const CLUB_ROLE_KEYS = GREEK_ROLE_KEYS;

export const SEED_ORGS = [
  {
    seedKey: "duet-seed-greek",
    short: "chapter",
    name: "Test Chapter (fake data)",
    type: "fraternity",
    campus: "Example University",
    councilOrLeague: "Test Council",
    roles: GREEK_ROLE_KEYS,
    extraSettings: {},
  },
  {
    seedKey: "duet-seed-sports",
    short: "team",
    name: "Test Sports Team (fake data)",
    type: "club_sports",
    campus: "Example University",
    councilOrLeague: "Test League",
    roles: ["owner", ...SPORTS_ROLE_KEYS],
    extraSettings: { sport_type: "soccer" },
  },
  {
    seedKey: "duet-seed-club",
    short: "club",
    name: "Test Student Club (fake data)",
    type: "general_org",
    campus: "Example University",
    councilOrLeague: null,
    roles: CLUB_ROLE_KEYS,
    extraSettings: {},
  },
];

/** "vice_president" → "Vice President" */
function humanRole(role) {
  return role.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

export function seedEmail(orgShort, role) {
  return `seed.${orgShort}.${role.replace(/_/g, "-")}@${SEED_EMAIL_DOMAIN}`;
}

export function seedFullName(orgShort, role) {
  const group = orgShort.charAt(0).toUpperCase() + orgShort.slice(1);
  return `Test ${group} ${humanRole(role)}`;
}

/** Every login this script makes: one per role per group. */
export function plannedLogins() {
  return SEED_ORGS.flatMap((org) =>
    org.roles.map((role) => ({
      seedKey: org.seedKey,
      orgShort: org.short,
      role,
      email: seedEmail(org.short, role),
      fullName: seedFullName(org.short, role),
    })),
  );
}

function decodeJwtPayload(key) {
  const parts = String(key).split(".");
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const payload = JSON.parse(json);
    return payload && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  }
}

function mentionsProduction(value) {
  if (String(value ?? "").toLowerCase().includes(PRODUCTION_PROJECT_REF)) return true;
  // A hosted key holds its project ref only inside the base64 payload.
  const ref = decodeJwtPayload(value)?.ref;
  return typeof ref === "string" && ref.toLowerCase() === PRODUCTION_PROJECT_REF;
}

/**
 * The address as a bare loopback origin ("http://127.0.0.1:54321"), or null
 * with the reasons it is not one. Nothing from the raw address is echoed.
 *
 * @param {string | null | undefined} url
 * @returns {{ origin: string | null, problems: string[] }}
 */
export function parseLoopbackOrigin(url) {
  if (!url) {
    return {
      origin: null,
      problems: ["No database address was found. Start Supabase locally or set SUPABASE_URL to the local address."],
    };
  }
  const raw = String(url).trim();
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { origin: null, problems: ["The database address is not a valid web address."] };
  }
  const problems = [];
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    problems.push("The database address must start with http:// or https://.");
  }
  if (!LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    problems.push("The database address is not on this computer. Only localhost, 127.0.0.1 or [::1] is allowed.");
  }
  if (parsed.username || parsed.password) {
    problems.push("The database address must not contain a user name or password.");
  }
  if (parsed.pathname !== "/" || parsed.search || parsed.hash || raw.includes("?") || raw.includes("#")) {
    problems.push("The database address must be only the protocol, host and port, such as http://127.0.0.1:54321.");
  }
  return { origin: problems.length === 0 ? parsed.origin : null, problems };
}

/**
 * Every reason this run must not touch the target. An empty list means the
 * target is a local database and the run was asked for on purpose.
 *
 * @param {{ argv: string[], env: Record<string, string | undefined>, url?: string | null, key?: string | null }} input
 * @returns {string[]}
 */
export function findSeedTargetProblems({ argv, env, url, key }) {
  const problems = [];

  if (!argv.includes(LOCAL_FLAG)) {
    problems.push(`Add ${LOCAL_FLAG} to confirm this is meant for a local test database.`);
  }

  if (String(env.NODE_ENV ?? "").trim().toLowerCase() === "production") {
    problems.push("NODE_ENV is production. This script only runs on a developer machine.");
  }

  const vercelVars = Object.keys(env).filter((name) => /^VERCEL/i.test(name) && env[name] !== undefined);
  if (vercelVars.length > 0) {
    problems.push(`Vercel settings are present (${vercelVars.join(", ")}). This script never runs on Vercel.`);
  }

  for (const [name, value] of Object.entries(env)) {
    if (/SUPABASE|DATABASE|POSTGRES/i.test(name) && mentionsProduction(value)) {
      problems.push(`${name} points at the live project. Unset it before seeding.`);
    }
  }

  if (url && mentionsProduction(url)) {
    problems.push("The database address is the live project.");
  }
  problems.push(...parseLoopbackOrigin(url).problems);

  if (!key) {
    problems.push("No local service key was found. Start Supabase locally or set SUPABASE_SERVICE_ROLE_KEY.");
  } else {
    if (mentionsProduction(key)) {
      problems.push("The service key belongs to the live project.");
    }
    const payload = decodeJwtPayload(key);
    if (payload && typeof payload.ref === "string" && payload.ref) {
      // Hosted projects stamp their project ref into the key; local keys have none.
      problems.push("The service key belongs to a hosted project, not a local one.");
    }
    if (payload && payload.role && payload.role !== "service_role") {
      problems.push("The key is not a service key, so it cannot create test logins.");
    }
  }

  return problems;
}

export class SeedStopped extends Error {}

function fail(message) {
  throw new SeedStopped(message);
}

/**
 * A fetch for the Supabase client that only talks to `origin` and never
 * follows a redirect. It never throws (a throw would be printed raw by the
 * auth client): a refused or failed request comes back as a 599 answer with a
 * plain message, and `stopReason()` says why, so `main` can stop cleanly.
 *
 * @param {string} origin
 * @param {typeof fetch} [baseFetch]
 * @returns {{ fetch: typeof fetch, stopReason: () => string | null }}
 */
export function createGuardedFetch(origin, baseFetch = globalThis.fetch) {
  let stop = null;
  const refuse = (message) => {
    stop ??= message;
    const body = JSON.stringify({ msg: message, message, error: message, code: "seed_guard" });
    return new Response(body, { status: 599, headers: { "content-type": "application/json" } });
  };
  const guardedFetch = async (input, init) => {
    let target;
    try {
      const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      target = new URL(href);
    } catch {
      return refuse("A request had an invalid address, so it was not sent.");
    }
    if (target.origin !== origin || target.username || target.password) {
      return refuse(`A request tried to leave ${origin}, so it was not sent.`);
    }
    let response;
    try {
      response = await baseFetch(input, { ...(init ?? {}), redirect: "manual" });
    } catch (err) {
      return refuse(`Could not reach the database at ${origin}: ${sanitizeErrorMessage(err, { origin })}`);
    }
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
      return refuse(`The database at ${origin} answered with a redirect, which this script never follows.`);
    }
    return response;
  };
  return { fetch: /** @type {typeof fetch} */ (guardedFetch), stopReason: () => stop };
}

/**
 * Reasons an existing login with a seed email must not be touched: any match
 * without this script's ownership mark in app_metadata.
 *
 * @param {Array<{ id?: string, email?: string | null, app_metadata?: Record<string, unknown> | null }>} existingUsers
 * @param {Iterable<string>} plannedEmails
 * @returns {string[]}
 */
export function findAccountOwnershipProblems(existingUsers, plannedEmails) {
  const wanted = new Set([...plannedEmails].map((e) => e.toLowerCase()));
  const problems = [];
  const seen = new Set();
  for (const user of existingUsers) {
    const email = String(user.email ?? "").toLowerCase();
    if (!wanted.has(email)) continue;
    if (seen.has(email)) {
      problems.push(`More than one login uses ${email}.`);
      continue;
    }
    seen.add(email);
    if (user.app_metadata?.seed_owner !== SEED_OWNER_MARK) {
      problems.push(`${email} already exists and was not made by this script, so it was left alone.`);
    }
  }
  return problems;
}

const SECRET_PATTERNS = [
  /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, // JWTs
  /\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, // new-style keys
  /\bBearer\s+\S+/gi,
  /\b[a-z0-9-]+\.supabase\.(?:co|in|com)\b\S*/gi, // hosted project hosts
];

/**
 * One short line with keys, tokens, connection strings and any address other
 * than `origin` removed. `secrets` (the key and password in use) are removed
 * by exact match whatever their format.
 *
 * @param {unknown} err
 * @param {{ origin?: string | null, secrets?: Array<string | null | undefined> }} [opts]
 */
export function sanitizeErrorMessage(err, { origin = null, secrets = [] } = {}) {
  let text = err instanceof Error ? err.message : String(err ?? "");
  for (const secret of secrets) {
    if (secret && secret.length >= 4) text = text.split(secret).join("[hidden]");
  }
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, "[hidden]");
  text = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]+/gi, (match) => {
    try {
      return origin && new URL(match).origin === origin ? origin : "[address hidden]";
    } catch {
      return "[address hidden]";
    }
  });
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > 300) text = `${text.slice(0, 297)}...`;
  return text || "Unknown error.";
}

/** Reads the local CLI's own report. Returns nothing when the CLI is missing or not running. */
function readLocalSupabaseStatus() {
  try {
    const out = execFileSync("supabase", ["status", "-o", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30_000,
    });
    const start = out.indexOf("{");
    if (start < 0) return {};
    let status;
    try {
      status = JSON.parse(out.slice(start));
    } catch {
      console.error("(Could not read `supabase status`: its output was not in the expected form.)");
      return {};
    }
    return {
      url: status.API_URL ?? null,
      key: status.SERVICE_ROLE_KEY ?? status.SECRET_KEY ?? null,
    };
  } catch (err) {
    const raw = String(err?.stderr ?? err?.message ?? "").split("\n")[0].trim();
    if (raw) console.error(`(Could not read \`supabase status\`: ${sanitizeErrorMessage(raw)})`);
    return {};
  }
}

export function resolveTarget(env) {
  const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || null;
  const key = env.SUPABASE_SERVICE_ROLE_KEY || null;
  if (url && key) return { url, key, source: "environment" };
  const cli = readLocalSupabaseStatus();
  return { url: url || cli.url || null, key: key || cli.key || null, source: "supabase status" };
}

async function listAllUsers(admin) {
  const users = [];
  for (let page = 1; page <= 500; page += 1) {
    const { data, error } = await admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Could not list logins: ${error.message}`);
    users.push(...data.users);
    if (data.users.length < 200) return users;
  }
  throw new SeedStopped("There are too many logins to check, so nothing was changed.");
}

async function findSeedOrgs(db, seedUserIds, orgs) {
  const found = new Map();
  for (const org of orgs) {
    const { data, error } = await db
      .from("organizations")
      .select("id, name, type")
      .eq("settings->>seed_key", org.seedKey)
      .limit(2);
    if (error) throw new Error(`Could not look up ${org.name}: ${error.message}`);
    const rows = data ?? [];
    if (rows.length > 1) {
      fail(`More than one group is marked as ${org.seedKey}. Fix that by hand first; nothing was changed.`);
    }
    if (rows.length === 1 && rows[0].type !== org.type) {
      fail(`A group marked as ${org.seedKey} is the wrong kind of group. Nothing was changed.`);
    }
    if (rows.length === 1) {
      // A seed group holds only seed logins; anything else means it is not ours.
      const { data: members, error: membersErr } = await db
        .from("org_members")
        .select("user_id")
        .eq("org_id", rows[0].id);
      if (membersErr) throw new Error(`Could not check the members of ${org.name}: ${membersErr.message}`);
      if ((members ?? []).some((m) => !seedUserIds.has(m.user_id))) {
        fail(`A group marked as ${org.seedKey} has members this script did not make, so it was left alone. Nothing was changed.`);
      }
      found.set(org.seedKey, rows[0].id);
    }
  }
  return found;
}

async function createOrg(db, org) {
  const { data, error } = await db
    .from("organizations")
    .insert({
      name: org.name,
      type: org.type,
      campus: org.campus,
      council_or_league: org.councilOrLeague,
      contact_email: `seed.${org.short}@${SEED_EMAIL_DOMAIN}`,
      settings: { seed_key: org.seedKey, seed_note: "Local test data only", ...org.extraSettings },
    })
    .select("id")
    .single();
  if (error) throw new Error(`Could not create ${org.name}: ${error.message}`);
  return data.id;
}

async function ensureLogin(admin, existingByEmail, login, password) {
  const attrs = {
    password,
    email_confirm: true,
    user_metadata: { full_name: login.fullName, seed: true },
    app_metadata: { seed_owner: SEED_OWNER_MARK },
  };
  const prior = existingByEmail.get(login.email);
  if (prior) {
    // Preflight already proved this login carries the ownership mark.
    const { error } = await admin.updateUserById(prior.id, attrs);
    if (error) throw new Error(`Could not update login ${login.email}: ${error.message}`);
    return prior.id;
  }
  const { data, error } = await admin.createUser({ email: login.email, ...attrs });
  if (error) throw new Error(`Could not create login ${login.email}: ${error.message}`);
  return data.user.id;
}

async function ensureMembership(db, orgId, userId, login) {
  const { error: profileErr } = await db
    .from("profiles")
    .upsert({ id: userId, full_name: login.fullName }, { onConflict: "id" });
  if (profileErr) throw new Error(`Could not save the profile for ${login.email}: ${profileErr.message}`);

  // Roster row first, so the officer seat the membership trigger opens links to it.
  const { data: rosterRows, error: rosterFindErr } = await db
    .from("member_profiles")
    .select("id")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .limit(1);
  if (rosterFindErr) throw new Error(`Could not read the roster for ${login.email}: ${rosterFindErr.message}`);

  const roster = {
    full_name: login.fullName,
    email: login.email,
    role: login.role,
    membership_status: login.status ?? "active",
  };
  const rosterWrite = rosterRows && rosterRows.length > 0
    ? db.from("member_profiles").update(roster).eq("id", rosterRows[0].id)
    : db.from("member_profiles").insert({ org_id: orgId, user_id: userId, ...roster });
  const { error: rosterErr } = await rosterWrite;
  if (rosterErr) throw new Error(`Could not save the roster entry for ${login.email}: ${rosterErr.message}`);

  const { error: memberErr } = await db
    .from("org_members")
    .upsert({ org_id: orgId, user_id: userId, role: login.role, status: login.status ?? "active" }, { onConflict: "org_id,user_id" });
  if (memberErr) throw new Error(`Could not save the membership for ${login.email}: ${memberErr.message}`);
}

/**
 * @param {string[]} [argv]
 * @param {Record<string, string | undefined>} [env]
 * @param {{ fetch?: typeof fetch }} [deps]
 */
export async function main(argv = process.argv.slice(2), env = process.env, deps = {}) {
  const target = resolveTarget(env);
  const problems = findSeedTargetProblems({ argv, env, url: target.url, key: target.key });
  if (problems.length > 0) {
    fail(`this does not look like a local test database.\n  - ${problems.join("\n  - ")}`);
  }
  const { origin } = parseLoopbackOrigin(target.url);
  if (!origin) fail("the database address is not a bare local address.");

  const password = env.SEED_TEST_PASSWORD ?? "";
  if (password.length < MIN_PASSWORD_LENGTH) {
    fail(`set SEED_TEST_PASSWORD to a test-only password of at least ${MIN_PASSWORD_LENGTH} characters. Every seed login uses it.`);
  }

  const { createClient } = await import("@supabase/supabase-js");
  const guard = createGuardedFetch(origin, deps.fetch ?? globalThis.fetch);
  const secrets = [target.key, password];
  const db = createClient(origin, target.key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: guard.fetch },
  });
  const admin = db.auth.admin;

  try {
    console.log(`\nSeeding local test data at ${origin} (settings from ${target.source}).\n`);

    // Preflight: read everything first, write nothing until it all checks out.
    const full = argv.includes(FULL_FLAG);
    const orgs = full ? [...SEED_ORGS, SECOND_CHAPTER] : SEED_ORGS;
    const logins = plannedLogins();
    const chapterLogins = logins.filter((l) => l.orgShort === "chapter").length;
    const extra = full ? [...extraMembers(chapterLogins), ...secondChapterLogins()] : [];
    const allUsers = await listAllUsers(admin);
    const ownershipProblems = findAccountOwnershipProblems(allUsers, [...logins, ...extra].map((l) => l.email));
    if (ownershipProblems.length > 0) {
      fail(`nothing was changed.\n  - ${ownershipProblems.join("\n  - ")}\n  Reset the local database (supabase db reset) to start clean.`);
    }
    const existingByEmail = new Map(
      allUsers
        .filter((u) => u.email)
        .map((u) => [String(u.email).toLowerCase(), u]),
    );
    const seedUserIds = new Set(
      allUsers.filter((u) => u.app_metadata?.seed_owner === SEED_OWNER_MARK).map((u) => u.id),
    );
    const existingOrgs = await findSeedOrgs(db, seedUserIds, orgs);
    const orgIds = new Map();

    for (const org of SEED_ORGS) {
      const orgId = existingOrgs.get(org.seedKey) ?? (await createOrg(db, org));
      orgIds.set(org.seedKey, orgId);
      console.log(`${org.name}`);
      for (const login of logins.filter((l) => l.seedKey === org.seedKey)) {
        const userId = await ensureLogin(admin, existingByEmail, login, password);
        await ensureMembership(db, orgId, userId, login);
        console.log(`  ${login.role.padEnd(20)} ${login.email}`);
      }
    }

    if (full) {
      const secondId = existingOrgs.get(SECOND_CHAPTER.seedKey) ?? (await createOrg(db, SECOND_CHAPTER));
      await seedFullChapter({
        db,
        chapterId: orgIds.get("duet-seed-greek"),
        secondId,
        roleLogins: chapterLogins,
        log: (line) => console.log(line),
        ensurePerson: async (orgId, login) => ensureMembership(db, orgId, await ensureLogin(admin, existingByEmail, login, password), login),
      });
    }

    console.log(`\nDone: ${SEED_ORGS.length} groups, ${logins.length} logins. They all use SEED_TEST_PASSWORD.\n`);
  } catch (err) {
    const guardStop = guard.stopReason();
    if (guardStop) throw new SeedStopped(guardStop);
    if (err instanceof SeedStopped) throw err;
    throw new SeedStopped(sanitizeErrorMessage(err, { origin, secrets }));
  }
}

function isInvokedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isInvokedDirectly()) {
  main().catch((err) => {
    const message = err instanceof SeedStopped ? err.message : sanitizeErrorMessage(err);
    console.error(`\nSeed stopped: ${message}\n`);
    process.exit(1);
  });
}
