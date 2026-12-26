/**
 * Agent 08, end to end against a LOCAL Supabase (never production): the real
 * routes, called as real people, with the real database rules.
 *
 *   supabase start
 *   AGENT08_LOCAL_SUPABASE_URL=http://127.0.0.1:54321 \
 *   AGENT08_LOCAL_SERVICE_KEY=<local service_role key> \
 *   AGENT08_LOCAL_JWT_SECRET=<local JWT secret> \
 *   npx vitest run tests/unit/08-events-local-db.test.ts
 *
 * Skipped when those are not set (CI's unit job has no database; the database
 * rules are also covered by supabase/tests/database/12_agent08_events_travel.test.sql).
 * Refuses to run against anything but 127.0.0.1 / localhost.
 */
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient as createSupabase, type SupabaseClient } from "@supabase/supabase-js";

const URL_ = process.env.AGENT08_LOCAL_SUPABASE_URL ?? "";
const SERVICE_KEY = process.env.AGENT08_LOCAL_SERVICE_KEY ?? "";
const JWT_SECRET = process.env.AGENT08_LOCAL_JWT_SECRET ?? "";
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(URL_);
const enabled = LOCAL && Boolean(SERVICE_KEY && JWT_SECRET);

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

/** A session token for a local test user, signed with the local secret. */
function tokenFor(userId: string): string {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(JSON.stringify({ sub: userId, role: "authenticated", aud: "authenticated", iat: now, exp: now + 3600 }));
  const signature = b64url(createHmac("sha256", JWT_SECRET).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${signature}`;
}

function clientFor(userId: string): SupabaseClient {
  const client = createSupabase(URL_, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${tokenFor(userId)}` } },
  });
  // Routes call auth.getUser(); answer from the token without a network call.
  (client.auth as unknown as { getUser: () => Promise<unknown> }).getUser = async () => ({ data: { user: { id: userId } }, error: null });
  return client;
}

const session: { userId: string | null } = { userId: null };
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    if (!session.userId) throw new Error("no test user");
    return clientFor(session.userId);
  },
  createServiceClient: async () => createSupabase(URL_, SERVICE_KEY, { auth: { persistSession: false } }),
}));

const service = enabled ? createSupabase(URL_, SERVICE_KEY, { auth: { persistSession: false } }) : (null as unknown as SupabaseClient);

const ORG = randomUUID();
const OTHER_ORG = randomUUID();
const people: Record<string, string> = {};
const memberIds: string[] = [];
const voterIds: string[] = [];
let EVENT = "";
let LIMITED_EVENT = "";
let TRIP = "";
let POLL = "";

async function makeUser(label: string): Promise<string> {
  const { data, error } = await service.auth.admin.createUser({ email: `${label}-${ORG.slice(0, 8)}@agent08.test`, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("no user");
  return data.user.id;
}

function as(label: string) {
  session.userId = people[label];
}

async function call(handler: (req: Request, args?: unknown) => Promise<Response>, url: string, body: unknown, params: Record<string, string> = {}) {
  const res = await handler(new Request(`http://localhost${url}`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve(params) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

describe.skipIf(!enabled)("Agent 08 against a local database", () => {
  beforeAll(async () => {
    for (const label of ["owner", "door2", "door3", "member", "outsider", "treasurer"]) people[label] = await makeUser(label);
    for (let i = 0; i < 10; i++) voterIds.push(await makeUser(`voter${i}`));

    const check = (r: { error: unknown }) => { if (r.error) throw r.error; };
    check(await service.from("organizations").insert([
      { id: ORG, name: "Agent 08 chapter", type: "fraternity", invite_code: ORG.slice(0, 8).toUpperCase(), join_slug: `a08-${ORG.slice(0, 8)}` },
      { id: OTHER_ORG, name: "Other chapter", type: "fraternity", invite_code: OTHER_ORG.slice(0, 8).toUpperCase(), join_slug: `a08-${OTHER_ORG.slice(0, 8)}` },
    ]));
    check(await service.from("org_members").insert([
      { org_id: ORG, user_id: people.owner, role: "owner", status: "active" },
      { org_id: ORG, user_id: people.door2, role: "social_chair", status: "active" },
      { org_id: ORG, user_id: people.door3, role: "risk_manager", status: "active" },
      { org_id: ORG, user_id: people.member, role: "general_member", status: "active" },
      { org_id: ORG, user_id: people.treasurer, role: "treasurer", status: "active" },
      { org_id: OTHER_ORG, user_id: people.outsider, role: "owner", status: "active" },
      ...voterIds.map((id) => ({ org_id: ORG, user_id: id, role: "general_member", status: "active" })),
    ]));

    // 148 members, with real-looking and awkward names.
    const rows = Array.from({ length: 148 }, (_, i) => ({
      id: randomUUID(),
      org_id: ORG,
      full_name: i % 37 === 0 ? `Jake O'Brien-Núñez ${i}` : `Member ${String(i).padStart(3, "0")}`,
      email: `m${i}-${ORG.slice(0, 8)}@agent08.test`,
    }));
    check(await service.from("member_profiles").insert(rows));
    memberIds.push(...rows.map((r) => r.id));
    check(await service.from("member_profiles").insert(voterIds.map((id, i) => ({ org_id: ORG, user_id: id, full_name: `Voter ${i}`, email: `v${i}-${ORG.slice(0, 8)}@agent08.test` }))));

    const { data: events, error } = await service.from("events").insert([
      { org_id: ORG, title: "Chapter meeting", type: "chapter_meeting", starts_at: new Date(Date.now() + 3600_000).toISOString(), status: "upcoming", is_point_opportunity: true, point_value: 2 },
      { org_id: ORG, title: "Limited mixer", type: "mixer", starts_at: new Date(Date.now() + 86400_000).toISOString(), status: "upcoming", rsvp_limit: 5, waitlist_enabled: true },
    ]).select("id, title");
    if (error || !events) throw error;
    EVENT = events.find((e) => e.title === "Chapter meeting")!.id;
    LIMITED_EVENT = events.find((e) => e.title === "Limited mixer")!.id;

    const trip = await service.from("greek_travel_trips").insert({ org_id: ORG, name: "Formal", start_date: "2027-03-01", end_date: "2027-03-03" }).select("id").single();
    if (trip.error) throw trip.error;
    TRIP = trip.data.id;
    const poll = await service.from("event_polls").insert({ event_id: EVENT, question: "Pizza?", options: ["Yes", "No"] }).select("id").single();
    if (poll.error) throw poll.error;
    POLL = poll.data.id;
  }, 120_000);

  afterAll(async () => {
    // Local only: remove the test chapters and users this file made.
    await service.from("organizations").delete().in("id", [ORG, OTHER_ORG]);
    for (const id of [...Object.values(people), ...voterIds]) await service.auth.admin.deleteUser(id);
  }, 120_000);

  it("checks in 148 people from three phones at once with no duplicates or losses", async () => {
    const { POST } = await import("@/app/api/events/[id]/checkin/route");
    const orders = [
      [...memberIds],
      [...memberIds].reverse(),
      [...memberIds].sort(() => Math.random() - 0.5),
    ];
    const phones = ["owner", "door2", "door3"];
    const results: Array<{ status: number; result?: string; points?: number }> = [];

    await Promise.all(orders.map(async (order, phone) => {
      for (const id of order) {
        // Each phone has its own session; requests interleave across phones.
        const userId = people[phones[phone]];
        const res = await (async () => {
          session.userId = userId;
          const handler = POST as unknown as (req: Request, args?: unknown) => Promise<Response>;
          const req = new Request(`http://localhost/api/events/${EVENT}/checkin`, {
            method: "POST",
            body: JSON.stringify({ action: "check_in", kind: "member", id }),
          });
          return handler(req, { params: Promise.resolve({ id: EVENT }) });
        })();
        const body = await res.json();
        results.push({ status: res.status, result: body.result, points: body.pointsAwarded });
      }
    }));

    expect(results).toHaveLength(444);
    expect(results.filter((r) => r.status !== 200)).toEqual([]);
    expect(results.filter((r) => r.result === "checked_in")).toHaveLength(148);
    expect(results.filter((r) => r.result === "already")).toHaveLength(296);

    const { data: rsvps } = await service.from("event_rsvps").select("member_id, checked_in").eq("event_id", EVENT);
    expect(rsvps).toHaveLength(148);
    expect(new Set(rsvps!.map((r) => r.member_id)).size).toBe(148);
    expect(rsvps!.every((r) => r.checked_in)).toBe(true);

    const { data: points } = await service.from("member_point_entries").select("member_id").eq("event_id", EVENT);
    expect(points).toHaveLength(148);
    expect(new Set(points!.map((p) => p.member_id)).size).toBe(148);
  }, 300_000);

  it("refuses a general member at the door, through the route", async () => {
    const { POST } = await import("@/app/api/events/[id]/checkin/route");
    as("member");
    const res = await call(POST as never, `/api/events/${EVENT}/checkin`, { action: "check_in", kind: "member", id: memberIds[0] }, { id: EVENT });
    expect(res.status).toBe(403);
    // Changed on purpose (migration 220, written as 158): the door now needs door access for
    // this event, not the old officer check, so the refusal reads differently.
    expect(res.body.error).toBe("You don't have permission to do this.");
  });

  it("gives a member one-night door access, through the routes, and only for that event", async () => {
    const checkin = await import("@/app/api/events/[id]/checkin/route");
    const access = await import("@/app/api/events/[id]/access/route");
    const door = checkin.POST as never;

    as("member");
    const self = await call(access.POST as never, `/api/events/${EVENT}/access`, { userId: people.member, permission: "scan_tickets", granted: true }, { id: EVENT });
    expect(self.status).toBe(403);

    as("owner");
    const grant = await call(access.POST as never, `/api/events/${EVENT}/access`, { userId: people.member, permission: "scan_tickets", granted: true }, { id: EVENT });
    expect(grant.status).toBe(200);

    // A fresh member who was not checked in yet earns their points.
    const fresh = randomUUID();
    const added = await service.from("member_profiles").insert({ id: fresh, org_id: ORG, full_name: "Late Arrival", email: `late-${ORG.slice(0, 8)}@agent08.test` });
    if (added.error) throw added.error;

    as("member");
    const ok = await call(door, `/api/events/${EVENT}/checkin`, { action: "check_in", kind: "member", id: fresh }, { id: EVENT });
    expect(ok.status).toBe(200);
    expect(ok.body.result).toBe("checked_in");
    expect(ok.body.pointsAwarded).toBe(2);

    const guest = await call(door, `/api/events/${EVENT}/checkin`, { action: "walk_in", name: "Sam Guest" }, { id: EVENT });
    expect(guest.status).toBe(200);
    expect(guest.body.name).toBe("Sam Guest");

    // The grant is for this event only.
    const other = await call(door, `/api/events/${LIMITED_EVENT}/checkin`, { action: "walk_in", name: "Not here" }, { id: LIMITED_EVENT });
    expect(other.status).toBe(403);

    // A helper still cannot see who else is helping.
    const list = await access.GET(new Request(`http://localhost/api/events/${EVENT}/access`), { params: Promise.resolve({ id: EVENT }) } as never);
    expect(list.status).toBe(403);

    as("owner");
    const revoke = await call(access.POST as never, `/api/events/${EVENT}/access`, { userId: people.member, permission: "scan_tickets", granted: false }, { id: EVENT });
    expect(revoke.status).toBe(200);
    as("member");
    const after = await call(door, `/api/events/${EVENT}/checkin`, { action: "walk_in", name: "Too late" }, { id: EVENT });
    expect(after.status).toBe(403);
  });

  it("refuses the treasurer at the door now that the door needs door access", async () => {
    const { POST } = await import("@/app/api/events/[id]/checkin/route");
    as("treasurer");
    const res = await call(POST as never, `/api/events/${EVENT}/checkin`, { action: "walk_in", name: "Nobody" }, { id: EVENT });
    expect(res.status).toBe(403);
  });

  it("does not let another chapter's owner reach the event", async () => {
    const { POST } = await import("@/app/api/events/[id]/checkin/route");
    as("outsider");
    const res = await call(POST as never, `/api/events/${EVENT}/checkin`, { action: "undo", kind: "rsvp", id: randomUUID() }, { id: EVENT });
    expect(res.status).toBe(404);
  });

  it("holds the last spots when ten people RSVP at once", async () => {
    const { POST } = await import("@/app/api/events/rsvp/route");
    const results = await Promise.all(voterIds.map(async (userId) => {
      const handler = POST as unknown as (req: Request) => Promise<Response>;
      session.userId = userId;
      const req = new Request("http://localhost/api/events/rsvp", {
        method: "POST",
        // The old browser fields are ignored; a fake capacity cannot skip the line.
        body: JSON.stringify({ eventId: LIMITED_EVENT, status: "going", capacity: 999, goingCount: 0 }),
      });
      const res = await handler(req);
      return res.json();
    }));
    expect(results.filter((r) => r.status === "going")).toHaveLength(5);
    expect(results.filter((r) => r.status === "waitlist")).toHaveLength(5);
    expect(results.filter((r) => r.status === "waitlist").map((r) => r.place).sort()).toEqual([1, 2, 3, 4, 5]);

    // One going member cancels; the first person waiting moves up and is told.
    const goingVoter = voterIds[results.findIndex((r) => r.status === "going")];
    session.userId = goingVoter;
    await (POST as unknown as (req: Request) => Promise<Response>)(new Request("http://localhost/api/events/rsvp", {
      method: "POST", body: JSON.stringify({ eventId: LIMITED_EVENT, status: "not_going" }),
    }));
    const { count } = await service.from("event_rsvps").select("id", { count: "exact", head: true }).eq("event_id", LIMITED_EVENT).eq("status", "going");
    expect(count).toBe(5);
    const { data: alerts } = await service.from("notifications").select("user_id").eq("type", "event_waitlist_promoted").in("user_id", voterIds);
    expect(alerts).toHaveLength(1);
  }, 120_000);

  it("counts one vote per person, through the route", async () => {
    const { PATCH } = await import("@/app/api/events/polls/route");
    const vote = async (option: number) => {
      const res = await (PATCH as unknown as (req: Request) => Promise<Response>)(new Request("http://localhost/api/events/polls", {
        method: "PATCH", body: JSON.stringify({ pollId: POLL, optionIndex: option }),
      }));
      return { status: res.status, body: await res.json() };
    };
    as("member");
    await Promise.all([vote(0), vote(0), vote(0)]);
    expect((await vote(0)).body.votes).toEqual({ 0: 1 });
    expect((await vote(1)).body.votes).toEqual({ 1: 1 });
    expect((await vote(5)).status).toBe(400);
    as("outsider");
    expect((await vote(0)).status).toBe(404);
  });

  it("lets members read trips but only travel managers change them, through the routes", async () => {
    const { PATCH } = await import("@/app/api/greek/travel/[tripId]/route");
    const patch = async (name: string) => {
      const res = await (PATCH as unknown as (req: Request, a: unknown) => Promise<Response>)(
        new Request(`http://localhost/api/greek/travel/${TRIP}`, { method: "PATCH", body: JSON.stringify({ orgId: ORG, name }) }),
        { params: Promise.resolve({ tripId: TRIP }) },
      );
      return res.status;
    };
    as("member");
    expect(await patch("Hijacked")).toBe(403);
    as("door2"); // social chair: an officer, but not a travel manager
    expect(await patch("Social")).toBe(403);
    as("owner");
    expect(await patch("Spring formal")).toBe(200);
    const { data } = await service.from("greek_travel_trips").select("name").eq("id", TRIP).single();
    expect(data?.name).toBe("Spring formal");
  });
});
