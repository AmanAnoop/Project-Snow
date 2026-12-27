import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./05-fake-supabase";

vi.mock("@/lib/supabase/server", () => ({ createServiceClient: vi.fn(), createClient: vi.fn() }));
vi.mock("@/lib/twilio", () => ({
  sendSms: vi.fn(),
  isOrgInQuietHours: vi.fn(async () => false),
  isWithinQuietHours: vi.fn(() => false),
}));

const { notify, OFFICER_ROLES, plainTextError } = await import("@/lib/notifications");
const { processDueScheduledMessages, previewAudience } = await import("@/lib/scheduled-comms");
const { MESSAGE_AUDIENCES, resolveAudienceMembers } = await import("@/lib/email");

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";

// user id, role, membership, phone, email
const PEOPLE: Array<[string, string, string, string | null, string | null, string]> = [
  ["u-owner", "owner", "active", "+15550000001", "owner@x.test", "current"],
  ["u-pres", "president", "active", "+15550000002", "pres@x.test", "current"],
  ["u-standards", "standards_chair", "active", "+15550000003", "standards@x.test", "current"],
  ["u-phil", "philanthropy_chair", "active", "+15550000004", "phil@x.test", "current"],
  ["u-nme", "nme_chair", "active", "+15550000005", "nme@x.test", "current"],
  ["u-alumnichair", "alumni_chair", "active", "+15550000006", "alumnichair@x.test", "current"],
  ["u-pr", "pr_chair", "active", "+15550000007", "pr@x.test", "current"],
  ["u-member", "general_member", "active", "+15550000008", "member@x.test", "current"],
  ["u-new", "general_member", "new_member", "+15550000010", "new@x.test", "current"],
  ["u-alum", "alumni", "alumni", "+15550000011", "alum@x.test", "current"],
  ["u-seat", "general_member", "active", "+15550000012", "seat@x.test", "current"],
  ["u-owes", "general_member", "active", "+15550000013", "owes@x.test", "overdue"],
  ["u-nophone", "general_member", "active", null, "nophone@x.test", "current"],
];

function fixture() {
  const orgMembers = PEOPLE.map(([id, role]) => ({ org_id: ORG, user_id: id, role, status: "active" }));
  orgMembers.push({ org_id: ORG, user_id: "u-removed", role: "president", status: "removed" });
  orgMembers.push({ org_id: OTHER_ORG, user_id: "u-elsewhere", role: "owner", status: "active" });

  const memberProfiles: Array<Record<string, unknown>> = PEOPLE.map(([id, , status, phone, email, pay], i) => ({
    id: `m-${i}`, org_id: ORG, user_id: id, full_name: id, phone, email, membership_status: status, payment_status: pay,
  }));
  memberProfiles.push({ id: "m-removed", org_id: ORG, user_id: "u-removed", full_name: "Removed", phone: "+15550000099", email: "r@x.test", membership_status: "removed", payment_status: "current" });
  // A second roster row (no account) with the same phone as u-member: one text, not two.
  memberProfiles.push({ id: "m-dupe", org_id: ORG, user_id: null, full_name: "Member again", phone: "(555) 000-0008", email: null, membership_status: "active", payment_status: "current" });
  memberProfiles.push({ id: "m-other", org_id: OTHER_ORG, user_id: "u-elsewhere", full_name: "Elsewhere", phone: "+15550000098", email: "e@x.test", membership_status: "active", payment_status: "current" });

  const profiles = PEOPLE.map(([id]) => ({
    id, full_name: id, phone: null, notification_email: true, notification_sms: id !== "u-alumnichair",
    notification_push: true, notification_preferences: {},
  }));

  return createFakeSupabase({
    org_members: orgMembers,
    member_profiles: memberProfiles,
    profiles,
    org_positions: [{ id: "pos-house", org_id: ORG, key: "house_manager", title: "House Manager" }],
    org_position_holders: [{ org_id: ORG, position_id: "pos-house", user_id: "u-seat", starts_on: null, ends_on: null }],
    organizations: [{ id: ORG, name: "Phi Test", timezone: "America/Chicago" }],
    notifications: [],
    message_deliveries: [],
    scheduled_messages: [],
    sms_opt_outs: [{ phone: "+15550000013" }],
    announcements: [],
    audit_logs: [],
  });
}

function senders() {
  return {
    sendPush: vi.fn(async () => ({ sent: 1, failed: 0 })),
    sendEmail: vi.fn(async () => ({ ok: true })),
    sendText: vi.fn(async (to: string, _body?: string, _opts?: unknown) => ({ sid: `SM-${to}`, status: "queued" })),
  };
}

function deps(client: ReturnType<typeof fixture>["client"], s = senders(), quiet = false) {
  return {
    service: client,
    pushConfigured: () => true,
    emailConfigured: () => true,
    textConfigured: () => true,
    inQuietHours: async () => quiet,
    appUrl: (p: string) => `https://app.test${p}`,
    ...s,
  };
}

describe("notify(): who is told", () => {
  it("tells every officer, including chairs the old list left out and custom seat holders", async () => {
    const { client, db } = fixture();
    const r = await notify({ orgId: ORG, to: { officers: true }, type: "general", title: "Officer note" }, deps(client));
    const told = new Set(db.notifications.map((n) => n.user_id));
    expect(told).toEqual(new Set(["u-owner", "u-pres", "u-standards", "u-phil", "u-nme", "u-alumnichair", "u-pr", "u-seat"]));
    expect(told.has("u-removed")).toBe(false); // removed officers are not told
    expect(told.has("u-elsewhere")).toBe(false); // nor another chapter's
    expect(r.recipients).toBe(8);
  });

  it("officer roles match the database's officer list", () => {
    for (const role of ["standards_chair", "philanthropy_chair", "nme_chair", "alumni_chair", "pr_chair"]) {
      expect(OFFICER_ROLES).toContain(role);
    }
  });

  it("tells exactly the people whose role grants a permission", async () => {
    const { client, db } = fixture();
    await notify({ orgId: ORG, to: { permission: "send_mass_texts" }, type: "general", title: "x" }, deps(client));
    expect(new Set(db.notifications.map((n) => n.user_id))).toEqual(new Set(["u-owner", "u-pres"]));
  });

  it("tells the holder of a seat", async () => {
    const { client, db } = fixture();
    await notify({ orgId: ORG, to: { seat: "house_manager" }, type: "general", title: "x" }, deps(client));
    expect(db.notifications.map((n) => n.user_id)).toEqual(["u-seat"]);
  });

  it("drops people who are not active members of the chapter", async () => {
    const { client, db } = fixture();
    const r = await notify({ orgId: ORG, to: { userIds: ["u-member", "u-removed", "u-elsewhere"] }, type: "general", title: "x" }, deps(client));
    expect(db.notifications.map((n) => n.user_id)).toEqual(["u-member"]);
    expect(r.recipients).toBe(1);
  });
});

describe("notify(): which channels", () => {
  it("never texts unless texts are asked for", async () => {
    const { client } = fixture();
    const s = senders();
    await notify({ orgId: ORG, to: { officers: true }, type: "general", title: "x" }, deps(client, s));
    expect(s.sendText).not.toHaveBeenCalled();
    expect(s.sendEmail).not.toHaveBeenCalled();
    expect(s.sendPush).toHaveBeenCalledTimes(8);
  });

  it("respects quiet hours unless it is urgent, and each person's text setting", async () => {
    const { client } = fixture();
    const quiet = senders();
    await notify({ orgId: ORG, to: { officers: true }, type: "general", title: "x", channels: ["sms"] }, deps(client, quiet, true));
    expect(quiet.sendText).not.toHaveBeenCalled();

    const urgent = senders();
    await notify({ orgId: ORG, to: { officers: true }, type: "general", title: "x", channels: ["sms"], urgent: true }, deps(client, urgent, true));
    const texted = urgent.sendText.mock.calls.map((c) => c[0]);
    expect(texted).toHaveLength(7);
    expect(texted).not.toContain("+15550000006"); // alumni chair turned texts off
  });

  it("keeps the body inside the app: outside channels get the title and a link", async () => {
    const { client, db } = fixture();
    const s = senders();
    await notify({
      orgId: ORG, to: { userIds: ["u-member"] }, type: "general", title: "New reply", body: "private words", link: "/chats/1",
      channels: ["in_app", "push", "email", "sms"],
    }, deps(client, s));
    expect(db.notifications[0].body).toBe("private words");
    const pushPayload = (s.sendPush.mock.calls[0] as unknown[])[2] as { body: string };
    expect(pushPayload.body).not.toContain("private");
    expect(JSON.stringify(s.sendEmail.mock.calls)).not.toContain("private");
    expect(String((s.sendText.mock.calls[0] as unknown[])[1])).toBe("New reply. Open TouseOS to see it: https://app.test/chats/1");
  });

  it("sends nothing twice for the same message (dedupe key)", async () => {
    const { client, db } = fixture();
    const s = senders();
    const input = { orgId: ORG, to: { officers: true as const }, type: "general", title: "x", channels: ["in_app", "push", "sms"] as const, dedupeKey: "event:1" };
    await notify({ ...input, channels: [...input.channels] }, deps(client, s));
    const second = await notify({ ...input, channels: [...input.channels] }, deps(client, s));
    expect(db.notifications).toHaveLength(8);
    expect(s.sendPush).toHaveBeenCalledTimes(8);
    expect(s.sendText).toHaveBeenCalledTimes(7);
    expect(second.sent).toEqual({ in_app: 0, push: 0, email: 0, sms: 0 });
    // One row per person per channel.
    const keys = db.message_deliveries.map((d) => `${d.user_id}:${d.channel}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("records a text that did not go out with a plain reason", async () => {
    const { client, db } = fixture();
    const s = senders();
    s.sendText.mockResolvedValueOnce({ sid: "", status: "opted_out", error: "This number has opted out of texts" } as never);
    await notify({ orgId: ORG, to: { userIds: ["u-member"] }, type: "general", title: "x", channels: ["sms"] }, deps(client, s));
    const row = db.message_deliveries.find((d) => d.channel === "sms");
    expect(row?.status).toBe("skipped");
    expect(row?.error_message).toBe(plainTextError("opted_out"));
  });
});

const EXPECTED_TEXTED: Record<string, string[]> = {
  // active + new members, one text per phone, minus STOP, minus "texts off", minus no phone
  all: ["+15550000001", "+15550000002", "+15550000003", "+15550000004", "+15550000005", "+15550000007", "+15550000008", "+15550000010", "+15550000012"],
  active: ["+15550000001", "+15550000002", "+15550000003", "+15550000004", "+15550000005", "+15550000007", "+15550000008", "+15550000010", "+15550000012"],
  officers: ["+15550000001", "+15550000002", "+15550000003", "+15550000004", "+15550000005", "+15550000007", "+15550000012"],
  new_members: ["+15550000010"],
  unpaid: [], // the only member who owes replied STOP
  alumni: ["+15550000011"],
};

describe("chapter texts: one message to each audience", () => {
  beforeEach(() => vi.clearAllMocks());

  for (const audience of MESSAGE_AUDIENCES) {
    it(`texts exactly the right people for "${audience}", once each`, async () => {
      const { client, db } = fixture();
      db.scheduled_messages.push({
        id: `msg-${audience}`, org_id: ORG, channel: "sms", title: null, body: `Hello ${audience}`,
        audience: [audience], created_by: "u-owner", scheduled_for: new Date(Date.now() - 1000).toISOString(),
        status: "scheduled", is_emergency: false,
      });
      const s = senders();
      // STOP is enforced inside sendSms; mirror that here.
      s.sendText.mockImplementation(async (to: string) =>
        to === "+15550000013" ? { sid: "", status: "opted_out", error: "opted out" } : { sid: `SM-${to}`, status: "queued" });
      const sendDeps = { textConfigured: () => true, emailConfigured: () => true, inQuietHours: async () => false, sendText: s.sendText, sendEmail: s.sendEmail };

      // Two runs at the same time, then a third: nobody is texted twice.
      await Promise.all([
        processDueScheduledMessages(client, { deps: sendDeps, batchSize: 2 }),
        processDueScheduledMessages(client, { deps: sendDeps, batchSize: 2 }),
      ]);
      await processDueScheduledMessages(client, { deps: sendDeps });

      const delivered = s.sendText.mock.calls.map((c) => c[0]).filter((to) => to !== "+15550000013");
      expect([...delivered].sort()).toEqual([...EXPECTED_TEXTED[audience]].sort());
      expect(new Set(delivered).size).toBe(delivered.length);

      const preview = await previewAudience(client, ORG, audience, "sms");
      expect(preview.willReceive).toBe(EXPECTED_TEXTED[audience].length);

      const msg = db.scheduled_messages[0];
      if (EXPECTED_TEXTED[audience].length > 0) expect(msg.status).toBe("sent");
      expect(s.sendText.mock.calls.every((c) => c[1] === `Hello ${audience}`)).toBe(true);
    });
  }

  it("leaves a text for later during quiet hours, then sends it once", async () => {
    const { client, db } = fixture();
    db.scheduled_messages.push({
      id: "msg-quiet", org_id: ORG, channel: "sms", title: null, body: "Night", audience: ["officers"],
      created_by: "u-owner", scheduled_for: new Date(Date.now() - 1000).toISOString(), status: "scheduled", is_emergency: false,
    });
    const s = senders();
    const base = { textConfigured: () => true, emailConfigured: () => true, sendText: s.sendText, sendEmail: s.sendEmail };
    await processDueScheduledMessages(client, { respectQuietHours: true, deps: { ...base, inQuietHours: async () => true } });
    expect(s.sendText).not.toHaveBeenCalled();
    expect(db.scheduled_messages[0].status).toBe("scheduled");
    await processDueScheduledMessages(client, { respectQuietHours: true, deps: { ...base, inQuietHours: async () => false } });
    expect(s.sendText).toHaveBeenCalledTimes(7);
  });

  it("does not take a text that waits for approval", async () => {
    const { client, db } = fixture();
    db.scheduled_messages.push({
      id: "msg-pending", org_id: ORG, channel: "sms", title: null, body: "x", audience: ["active"],
      created_by: "u-owner", scheduled_for: new Date(Date.now() - 1000).toISOString(), status: "pending_approval",
    });
    const s = senders();
    await processDueScheduledMessages(client, { deps: { textConfigured: () => true, inQuietHours: async () => false, sendText: s.sendText } });
    expect(s.sendText).not.toHaveBeenCalled();
  });

  it("works through a large send in batches across runs without repeats", async () => {
    const { client, db } = fixture();
    for (let i = 0; i < 148; i++) {
      const uid = `bulk-${i}`;
      db.org_members.push({ org_id: ORG, user_id: uid, role: "general_member", status: "active" });
      db.member_profiles.push({ id: `mb-${i}`, org_id: ORG, user_id: uid, full_name: uid, phone: `+1555100${String(i).padStart(4, "0")}`, email: null, membership_status: "active", payment_status: "current" });
    }
    db.scheduled_messages.push({
      id: "msg-big", org_id: ORG, channel: "sms", title: null, body: "Big", audience: ["active"],
      created_by: "u-owner", scheduled_for: new Date(Date.now() - 1000).toISOString(), status: "scheduled", is_emergency: false,
    });
    const s = senders();
    let clock = 0;
    const sendDeps = {
      textConfigured: () => true, inQuietHours: async () => false, sendText: s.sendText,
      now: () => clock,
    };
    // Each send "takes" one second; each run has 30 seconds.
    s.sendText.mockImplementation(async (to: string) => { clock += 1000; return { sid: `SM-${to}`, status: "queued" }; });
    let runs = 0;
    while (db.scheduled_messages[0].status !== "sent" && runs < 20) {
      await processDueScheduledMessages(client, { deps: sendDeps, timeBudgetMs: 30_000, batchSize: 25 });
      runs++;
    }
    expect(runs).toBeGreaterThan(1); // it did not try to do it all at once
    // The number that replied STOP is refused inside sendSms (not mocked here).
    const to = s.sendText.mock.calls.map((c) => c[0]).filter((n) => n !== "+15550000013");
    expect(to).toHaveLength(148 + EXPECTED_TEXTED.active.length);
    expect(new Set(to).size).toBe(to.length);
  });
});

describe("when consent to texts can't be looked up", () => {
  it("a scheduled message stops, stays ready, and goes to everyone once when it can", async () => {
    const { client, db } = fixture();
    db.scheduled_messages.push({
      id: "msg-wait", org_id: ORG, channel: "sms", title: null, body: "Hi", audience: ["active"],
      created_by: "u-owner", scheduled_for: new Date(Date.now() - 1000).toISOString(), status: "scheduled", is_emergency: false,
    });
    const s = senders();
    const reached: string[] = [];
    let up = false;
    s.sendText.mockImplementation(async (to: string) => {
      if (!up) return { sid: "", status: "try_again", error: "x" } as never;
      reached.push(to);
      return { sid: `SM-${to}`, status: "queued" };
    });
    const run = () => processDueScheduledMessages(client, { deps: { textConfigured: () => true, inQuietHours: async () => false, sendText: s.sendText }, batchSize: 3 });
    await run();
    // One batch finds out. It doesn't go round and round.
    expect(s.sendText.mock.calls.length).toBeLessThanOrEqual(3);
    expect(db.scheduled_messages[0].status).toBe("sending");
    expect(new Set(db.message_deliveries.filter((d) => d.status !== "skipped").map((d) => d.status))).toEqual(new Set(["queued"]));
    up = true;
    await run();
    expect(reached).toHaveLength(EXPECTED_TEXTED.active.length + 1);
    expect(new Set(reached).size).toBe(reached.length);
    expect(db.scheduled_messages[0].status).toBe("sent");
  });
});

describe("audience lists", () => {
  it("the officers email list includes every chair", async () => {
    const { client } = fixture();
    const members = await resolveAudienceMembers(client, ORG, "officers");
    expect(new Set(members.map((m) => m.user_id))).toEqual(
      new Set(["u-owner", "u-pres", "u-standards", "u-phil", "u-nme", "u-alumnichair", "u-pr", "u-seat"]),
    );
  });

  it("an unknown audience falls back to the active chapter, not everyone ever", async () => {
    const { client } = fixture();
    const members = await resolveAudienceMembers(client, ORG, "everyone-including-removed");
    expect(members.some((m) => m.user_id === "u-removed")).toBe(false);
  });
});
