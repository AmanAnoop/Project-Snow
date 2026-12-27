import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  CHAPTER_SIZE, extraMembers, fixedId, NEXT_EVENT, owed, plannedCharges, plannedEvents, SECOND_CHAPTER, secondChapterLogins, seedFullChapter, SUSPENDED,
} from "@/scripts/seed-full-chapter.mjs";
import { GREEK_ROLE_KEYS, LOCAL_FLAG, main, plannedLogins, PRODUCTION_PROJECT_REF, SeedStopped } from "@/scripts/seed-test-chapter.mjs";

const NOW = Date.parse("2027-01-10T18:00:00Z");
const ROLES = GREEK_ROLE_KEYS.length;

/** The columns a table really has, from the migrations, so a renamed one fails here and not in GitHub's checks. */
function columnsOf(table: string): Set<string> {
  const schema = readFileSync("supabase/migrations/001_schema.sql", "utf8");
  const made = schema.slice(schema.indexOf(`CREATE TABLE ${table} (`)).split("\n);")[0];
  return new Set([...made.matchAll(/^ {2}([a-z_]+) /gm)].map((m) => m[1]));
}

describe("the full fake chapter", () => {
  it("has 148 people, one of them suspended, each with their own fake address", () => {
    const people = extraMembers(ROLES);
    expect(ROLES + people.length).toBe(CHAPTER_SIZE);
    expect(people.filter((p) => p.status === "suspended")).toEqual([SUSPENDED]);
    const emails = [...plannedLogins(), ...people, ...secondChapterLogins()].map((p) => p.email);
    expect(new Set(emails).size).toBe(emails.length);
    expect(emails.every((e) => e.endsWith("@example.test"))).toBe(true);
  });

  it("charges two semesters, with nothing overdue and $300 open for the general member", () => {
    const members = Array.from({ length: 9 }, (_, i) => ({ id: `m${i}`, known: i === 4 }));
    type Charge = { member_id: string; amount: number; paid_amount: number; status: string; due_date: string };
    const charges = plannedCharges(members, "org", NOW) as Charge[];
    expect(charges).toHaveLength(18);
    expect(owed(charges.filter((c) => c.member_id === "m4"))).toBe(300);
    expect(charges.filter((c) => c.status !== "paid").every((c) => c.due_date > "2027-01-10")).toBe(true);
    for (const c of charges) expect(c.status).toBe(c.paid_amount === c.amount ? "paid" : c.paid_amount > 0 ? "partial" : "pending");
    for (const column of Object.keys(charges[0])) expect(columnsOf("payments")).toContain(column);
  });

  it("has 100 events, and the next one is always ahead", () => {
    for (const hour of ["00:30", "12:00", "23:30"]) {
      const now = Date.parse(`2027-01-10T${hour}:00Z`);
      const events = plannedEvents("org", now);
      expect([events.length, new Set(events.map((e) => e.id)).size]).toEqual([100, 100]);
      const ahead = events.filter((e) => Date.parse(e.starts_at) > now);
      expect(ahead[0].title).toBe(NEXT_EVENT);
      expect(ahead).toHaveLength(30);
      expect(events.every((e) => (e.status === "upcoming") === Date.parse(e.starts_at) > now)).toBe(true);
    }
    for (const column of Object.keys(plannedEvents("org", NOW)[0])) expect(columnsOf("events")).toContain(column);
  });

  it("makes the same rows the second time", () => {
    expect(fixedId("x")).toBe(fixedId("x"));
    expect(fixedId("x")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(plannedEvents("org", NOW)).toEqual(plannedEvents("org", NOW));
  });

  it("saves people first, then dues for those who pay, then events", async () => {
    const steps: string[] = [];
    const people: Array<{ orgId: string; email: string }> = [];
    const saved: Record<string, unknown[]> = {};
    const roster = [{ id: "a", email: "seed.chapter.general-member@example.test", role: "general_member" }, { id: "b", email: "x@example.test", role: "parent" }];
    const db = { from: (table: string) => ({
      select: () => ({ eq: () => ({ order: async () => { steps.push("roster"); return { data: roster, error: null }; } }) }),
      upsert: async (rows: unknown[], how: object) => { steps.push(table); saved[table] = rows; expect(how).toEqual({ onConflict: "id" }); return { data: null, error: null }; },
    }) };
    await seedFullChapter({ db, chapterId: "one", secondId: "two", roleLogins: ROLES, ensurePerson: async (orgId, login) => { people.push({ orgId, email: login.email }); } });
    expect(steps).toEqual(["roster", "payments", "events"]);
    expect([saved.payments.length, saved.events.length]).toEqual([2, 100]);
    expect(people.filter((p) => p.orgId === "one")).toHaveLength(CHAPTER_SIZE - ROLES);
    expect(people.filter((p) => p.orgId === "two")).toHaveLength(SECOND_CHAPTER.roles.length);
  });

  it("stops with a clear reason when a row can't be saved", async () => {
    const db = { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: null, error: { message: "no such table" } }) }) }) }) };
    await expect(seedFullChapter({ db, chapterId: "one", secondId: "two", roleLogins: ROLES, ensurePerson: async () => {} })).rejects.toThrow("Could not save the roster: no such table");
  });

  it.each([
    ["the live project", `https://${PRODUCTION_PROJECT_REF}.supabase.co`, [LOCAL_FLAG, "--full"]], ["any hosted project", "https://other.supabase.co", [LOCAL_FLAG, "--full"]],
    ["a local one without --local", "http://127.0.0.1:54321", ["--full"]],
  ])("never touches %s", async (_what, url, argv) => {
    const fetch = vi.fn();
    vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(main(argv, { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_localonlyexample", SEED_TEST_PASSWORD: "a long test password" }, { fetch })).rejects.toBeInstanceOf(SeedStopped);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the browser tests", () => {
  const load = async (env: Record<string, string>) => {
    vi.resetModules();
    for (const name of ["E2E_APP_URL", "NEXT_PUBLIC_SUPABASE_URL", "VERCEL"]) vi.stubEnv(name, env[name] ?? "");
    if (!env.E2E_APP_URL) vi.stubEnv("E2E_APP_URL", undefined);
    try { return await import("@/playwright.config.mjs"); } finally { vi.unstubAllEnvs(); }
  };
  it("run on a phone's screen against this machine", async () => {
    const { default: config } = await load({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" });
    expect(config.use?.baseURL).toBe("http://127.0.0.1:3000");
    expect(config.projects?.[0].use?.viewport).toEqual({ width: 390, height: 844 });
    expect(config.retries).toBe(0);
  });
  it.each<[string, Record<string, string>]>([
    ["the live database", { NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_PROJECT_REF}.supabase.co` }], ["no database", {}],
    ["a site on the internet", { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", E2E_APP_URL: "https://touse.example.com" }],
    ["a preview", { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", VERCEL: "1" }],
  ])("refuse to run against %s", async (_what, env) => {
    await expect(load(env)).rejects.toThrow(/only run against a local app and database/);
  });
});
