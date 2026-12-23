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
 * It refuses to run unless every guard in `findSeedTargetProblems` passes.
 * New-style `sb_secret_` keys carry no project ref, so for those the
 * local-address check is the guard that keeps a hosted project out.
 * Safe to run twice: it finds its own groups and logins and updates them in
 * place. It never deletes anything.
 */

import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const PRODUCTION_PROJECT_REF = "giwnjysprfizhspzfakz";
export const LOCAL_FLAG = "--local";
export const SEED_EMAIL_DOMAIN = "example.test";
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

  if (!url) {
    problems.push("No database address was found. Start Supabase locally or set SUPABASE_URL to the local address.");
  } else {
    if (mentionsProduction(url)) {
      problems.push("The database address is the live project.");
    }
    let parsed = null;
    try {
      parsed = new URL(url);
    } catch {
      problems.push("The database address is not a valid web address.");
    }
    if (parsed) {
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        problems.push("The database address must start with http:// or https://.");
      }
      if (!LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
        problems.push(`The database address (${parsed.hostname}) is not on this computer. Only localhost or 127.0.0.1 is allowed.`);
      }
      if (parsed.username || parsed.password) {
        problems.push("The database address must not contain a user name or password.");
      }
    }
  }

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
    const status = JSON.parse(out.slice(start));
    return {
      url: status.API_URL ?? null,
      key: status.SERVICE_ROLE_KEY ?? status.SECRET_KEY ?? null,
    };
  } catch (err) {
    const why = String(err?.stderr ?? err?.message ?? "").trim().split("\n")[0];
    if (why) console.error(`(Could not read \`supabase status\`: ${why})`);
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

export class SeedStopped extends Error {}

function fail(message) {
  throw new SeedStopped(message);
}

async function findUsersByEmail(admin, wanted) {
  const found = new Map();
  for (let page = 1; page <= 200 && found.size < wanted.size; page += 1) {
    const { data, error } = await admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Could not list logins: ${error.message}`);
    for (const u of data.users) {
      const email = String(u.email ?? "").toLowerCase();
      if (wanted.has(email)) found.set(email, u);
    }
    if (data.users.length < 200) break;
  }
  return found;
}

async function ensureOrg(db, org) {
  const { data: existing, error: findErr } = await db
    .from("organizations")
    .select("id, name, type")
    .eq("settings->>seed_key", org.seedKey)
    .limit(2);
  if (findErr) throw new Error(`Could not look up ${org.name}: ${findErr.message}`);
  if ((existing ?? []).length > 1) {
    throw new Error(`More than one group is marked as ${org.seedKey}. Fix that by hand first; nothing was changed.`);
  }

  const settings = { seed_key: org.seedKey, seed_note: "Local test data only", ...org.extraSettings };
  if (existing && existing.length === 1) {
    const row = existing[0];
    if (row.type !== org.type) {
      throw new Error(`${row.name} is marked as ${org.seedKey} but is the wrong kind of group. Nothing was changed.`);
    }
    return row.id;
  }

  const { data: created, error } = await db
    .from("organizations")
    .insert({
      name: org.name,
      type: org.type,
      campus: org.campus,
      council_or_league: org.councilOrLeague,
      contact_email: `seed.${org.short}@${SEED_EMAIL_DOMAIN}`,
      settings,
    })
    .select("id")
    .single();
  if (error) throw new Error(`Could not create ${org.name}: ${error.message}`);
  return created.id;
}

async function ensureLogin(admin, existingByEmail, login, password) {
  const prior = existingByEmail.get(login.email);
  if (prior) {
    const { error } = await admin.updateUserById(prior.id, {
      password,
      email_confirm: true,
      user_metadata: { full_name: login.fullName, seed: true },
    });
    if (error) throw new Error(`Could not update login ${login.email}: ${error.message}`);
    return prior.id;
  }
  const { data, error } = await admin.createUser({
    email: login.email,
    password,
    email_confirm: true,
    user_metadata: { full_name: login.fullName, seed: true },
  });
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
    membership_status: "active",
  };
  const rosterWrite = rosterRows && rosterRows.length > 0
    ? db.from("member_profiles").update(roster).eq("id", rosterRows[0].id)
    : db.from("member_profiles").insert({ org_id: orgId, user_id: userId, ...roster });
  const { error: rosterErr } = await rosterWrite;
  if (rosterErr) throw new Error(`Could not save the roster entry for ${login.email}: ${rosterErr.message}`);

  const { error: memberErr } = await db
    .from("org_members")
    .upsert({ org_id: orgId, user_id: userId, role: login.role, status: "active" }, { onConflict: "org_id,user_id" });
  if (memberErr) throw new Error(`Could not save the membership for ${login.email}: ${memberErr.message}`);
}

/**
 * @param {string[]} [argv]
 * @param {Record<string, string | undefined>} [env]
 */
export async function main(argv = process.argv.slice(2), env = process.env) {
  const target = resolveTarget(env);
  const problems = findSeedTargetProblems({ argv, env, url: target.url, key: target.key });
  if (problems.length > 0) {
    fail(`this does not look like a local test database.\n  - ${problems.join("\n  - ")}`);
  }

  const password = env.SEED_TEST_PASSWORD ?? "";
  if (password.length < MIN_PASSWORD_LENGTH) {
    fail(`set SEED_TEST_PASSWORD to a test-only password of at least ${MIN_PASSWORD_LENGTH} characters. Every seed login uses it.`);
  }

  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient(target.url, target.key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const admin = db.auth.admin;

  console.log(`\nSeeding local test data at ${target.url} (settings from ${target.source}).\n`);

  const logins = plannedLogins();
  const existingByEmail = await findUsersByEmail(admin, new Set(logins.map((l) => l.email)));

  for (const org of SEED_ORGS) {
    const orgId = await ensureOrg(db, org);
    console.log(`${org.name}`);
    for (const login of logins.filter((l) => l.seedKey === org.seedKey)) {
      const userId = await ensureLogin(admin, existingByEmail, login, password);
      await ensureMembership(db, orgId, userId, login);
      console.log(`  ${login.role.padEnd(20)} ${login.email}`);
    }
  }

  console.log(`\nDone: ${SEED_ORGS.length} groups, ${logins.length} logins. They all use SEED_TEST_PASSWORD.\n`);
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
    console.error(`\nSeed stopped: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
