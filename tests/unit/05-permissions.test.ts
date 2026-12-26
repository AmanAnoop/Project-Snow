import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./05-fake-supabase";
import { getRolePermissions, type Permission, type RoleName } from "@/lib/permissions";

// Agent 05 on the shared permission system: a person's access is their role
// plus any seat they hold. The same rules are tried straight against the
// database in supabase/tests/database/05_agent_messages_permissions.test.sql.

const ORG = "11111111-1111-4111-8111-111111111111";
const MSG = "22222222-2222-4222-8222-222222222222";

const state: {
  user: { id: string } | null;
  fake: ReturnType<typeof createFakeSupabase> | null;
  /** Extra permissions from seats, by person. */
  seats: Record<string, Permission[]>;
} = { user: null, fake: null, seats: {} };

function permissionsOf(userId: string | undefined): Permission[] {
  const m = state.fake!.db.org_members?.find((r) => r.org_id === ORG && r.user_id === userId && r.status === "active");
  if (!m || !userId) return [];
  return [...new Set([...getRolePermissions(m.role as RoleName), ...(state.seats[userId] ?? [])])];
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => state.fake!.client.from(t),
    rpc: (f: string, a: Record<string, unknown>) => {
      if (f === "effective_permissions") return Promise.resolve({ data: permissionsOf(state.user?.id), error: null });
      if (f === "has_permission") {
        return Promise.resolve({ data: permissionsOf(state.user?.id).includes(a.p_permission as Permission), error: null });
      }
      return state.fake!.client.rpc(f, a);
    },
    auth: { getUser: async () => ({ data: { user: state.user } }) },
  }),
  createServiceClient: async () => ({
    from: (t: string) => state.fake!.client.from(t),
    rpc: (f: string, a: Record<string, unknown>) => {
      if (f === "org_permission_holders") {
        const ids = (state.fake!.db.org_members ?? [])
          .filter((m) => m.org_id === a.p_org_id && m.status === "active")
          .map((m) => String(m.user_id))
          .filter((id) => permissionsOf(id).includes(a.p_permission as Permission));
        return Promise.resolve({ data: ids, error: null });
      }
      return state.fake!.client.rpc(f, a);
    },
  }),
}));

const { DELETE: deleteMessage } = await import("@/app/api/chats/messages/[messageId]/route");
const { GET: getDeliveries } = await import("@/app/api/comms/deliveries/route");
const { POST: postSchedule } = await import("@/app/api/comms/schedule/route");
const { resolveNotifyRecipients } = await import("@/lib/notifications");
const { createServiceClient } = await import("@/lib/supabase/server");

beforeEach(() => {
  state.seats = {};
  state.fake = createFakeSupabase({
    org_members: [
      { org_id: ORG, user_id: "seat-holder", role: "general_member", status: "active" },
      { org_id: ORG, user_id: "treasurer", role: "treasurer", status: "active" },
      { org_id: ORG, user_id: "author", role: "general_member", status: "active" },
      { org_id: ORG, user_id: "president", role: "president", status: "active" },
    ],
    chat_messages: [{ id: MSG, org_id: ORG, room_id: "room-1", sender_id: "author", body: "hello", hidden_at: null }],
    scheduled_messages: [],
    message_deliveries: [],
  });
});

const hide = () =>
  deleteMessage(new Request(`https://t.test/api/chats/messages/${MSG}`, { method: "DELETE" }), {
    params: Promise.resolve({ messageId: MSG }),
  });

describe("chat moderation follows permissions, not role names", () => {
  it("a member whose seat grants texting can hide a message", async () => {
    state.seats["seat-holder"] = ["send_mass_texts"];
    state.user = { id: "seat-holder" };
    const res = await hide();
    expect(res.status).toBe(200);
    expect(state.fake!.db.chat_messages[0].hidden_at).toBeTruthy();
  });

  it("a treasurer without a moderating permission cannot hide a message", async () => {
    state.user = { id: "treasurer" };
    const res = await hide();
    expect(res.status).toBe(403);
    expect(state.fake!.db.chat_messages[0].hidden_at).toBeNull();
  });
});

describe("chapter texts and their delivery results", () => {
  const deliveries = () => getDeliveries(new Request(`https://t.test/api/comms/deliveries?orgId=${ORG}`), { params: Promise.resolve({}) });

  it("a seat holder with the texting permission can see delivery results", async () => {
    state.seats["seat-holder"] = ["send_mass_texts"];
    state.user = { id: "seat-holder" };
    expect((await deliveries()).status).toBe(200);
  });

  it("the same member without the seat cannot", async () => {
    state.user = { id: "seat-holder" };
    const res = await deliveries();
    expect(res.status).toBe(403);
    expect((await res.json()).error).not.toMatch(/permission_|rpc|role/i);
  });

  it("a treasurer can no longer schedule an announcement", async () => {
    state.user = { id: "treasurer" };
    const res = await postSchedule(
      new Request("https://t.test/api/comms/schedule", {
        method: "POST",
        body: JSON.stringify({ orgId: ORG, channel: "announcement", title: "Hi", body: "Meeting", scheduledFor: new Date(Date.now() + 3_600_000).toISOString() }),
      }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(403);
    expect(state.fake!.db.scheduled_messages).toHaveLength(0);
  });
});

describe("alerts sent to everyone with a permission", () => {
  it("include seat holders and leave out roles without it", async () => {
    state.seats["seat-holder"] = ["send_mass_texts"];
    const service = await createServiceClient();
    const ids = await resolveNotifyRecipients(service as never, ORG, [{ permission: "send_mass_texts" }]);
    expect(ids).toEqual(expect.arrayContaining(["seat-holder", "president"]));
    expect(ids).not.toContain("treasurer");
  });
});
