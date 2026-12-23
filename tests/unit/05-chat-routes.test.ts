import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./05-fake-supabase";
import { getRolePermissions, type RoleName } from "@/lib/permissions";

// Route-level checks for the chat rules. The same rules are tried straight
// against the database in supabase/tests/database/05_agent_messages_alerts.test.sql.

const ORG = "11111111-1111-4111-8111-111111111111";
const state: { user: { id: string } | null; fake: ReturnType<typeof createFakeSupabase> | null } = { user: null, fake: null };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    ...(state.fake!.client as unknown as Record<string, unknown>),
    from: (t: string) => state.fake!.client.from(t),
    rpc: (f: string, a: Record<string, unknown>) => {
      // The signed-in person's permissions, as effective_permissions works out from their role.
      if (f === "effective_permissions") {
        const m = state.fake!.db.org_members?.find((r) => r.org_id === a.p_org_id && r.user_id === state.user?.id);
        return Promise.resolve({ data: m ? getRolePermissions(m.role as RoleName) : [], error: null });
      }
      return state.fake!.client.rpc(f, a);
    },
    auth: { getUser: async () => ({ data: { user: state.user } }) },
  }),
  createServiceClient: async () => state.fake!.client,
}));

const { PATCH, DELETE } = await import("@/app/api/chats/messages/[messageId]/route");
const { mapTwilioStatus, deliveryFailureReason, deliveryReportUrl } = await import("@/lib/twilio");

function setup() {
  state.fake = createFakeSupabase({
    org_members: [
      { org_id: ORG, user_id: "officer", role: "president", status: "active" },
      { org_id: ORG, user_id: "member", role: "general_member", status: "active" },
      { org_id: ORG, user_id: "other", role: "general_member", status: "active" },
    ],
    chat_messages: [{ id: "msg-1", org_id: ORG, room_id: "room-1", sender_id: "member", body: "original", hidden_at: null }],
  });
}

const call = (fn: typeof PATCH, body?: unknown) =>
  fn(new Request("https://t.test/api/chats/messages/msg-1", { method: "PATCH", body: body ? JSON.stringify(body) : undefined }), { params: Promise.resolve({ messageId: "msg-1" }) });

beforeEach(setup);

describe("chat messages through the route", () => {
  it("an officer cannot rewrite someone else's message", async () => {
    state.user = { id: "officer" };
    const res = await call(PATCH, { body: "officer words" });
    expect(res.status).toBe(403);
    expect(state.fake!.db.chat_messages[0].body).toBe("original");
  });

  it("an officer hides someone else's message instead of deleting it", async () => {
    state.user = { id: "officer" };
    const res = await DELETE(new Request("https://t.test", { method: "DELETE" }), { params: Promise.resolve({ messageId: "msg-1" }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hidden: true });
    expect(state.fake!.db.chat_messages).toHaveLength(1);
    expect(state.fake!.db.chat_messages[0].hidden_at).toBeTruthy();
  });

  it("a member cannot hide or delete someone else's message", async () => {
    state.user = { id: "other" };
    expect((await call(PATCH, { hidden: true })).status).toBe(403);
    const res = await DELETE(new Request("https://t.test", { method: "DELETE" }), { params: Promise.resolve({ messageId: "msg-1" }) });
    expect(res.status).toBe(403);
    expect(state.fake!.db.chat_messages[0].hidden_at).toBeNull();
  });

  it("the sender can edit, with a plain error for an empty message", async () => {
    state.user = { id: "member" };
    expect((await call(PATCH, { body: "   " })).status).toBe(400);
    const res = await call(PATCH, { body: "fixed" });
    expect(res.status).toBe(200);
    expect(state.fake!.db.chat_messages[0].body).toBe("fixed");
  });

  it("a signed-out person gets a plain sentence", async () => {
    state.user = null;
    const res = await call(PATCH, { body: "x" });
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Your session has ended. Sign in again.");
  });
});

describe("Twilio delivery reports", () => {
  it("maps Twilio's words to ours and never treats 'accepted' as news", () => {
    expect(mapTwilioStatus("delivered")).toBe("delivered");
    expect(mapTwilioStatus("undelivered")).toBe("failed");
    expect(mapTwilioStatus("failed")).toBe("failed");
    expect(mapTwilioStatus("sent")).toBe("sent");
    expect(mapTwilioStatus("accepted")).toBeNull();
    expect(mapTwilioStatus("queued")).toBeNull();
  });

  it("explains a failure in plain words", () => {
    expect(deliveryFailureReason("30006")).toBe("The number on file is a landline or cannot get texts.");
    expect(deliveryFailureReason("99999")).toBe("The text could not be delivered.");
    expect(deliveryFailureReason(null)).toBe("The text could not be delivered.");
  });

  it("sends Twilio's report back with our own delivery id, and never to a local address", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.org");
    const id = "0f0e0d0c-0b0a-4909-8807-060504030201";
    expect(deliveryReportUrl(id)).toBe(`https://app.example.org/api/twilio/status?d=${id}`);
    expect(deliveryReportUrl("not-an-id")).toBe("https://app.example.org/api/twilio/status");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    vi.stubEnv("NODE_ENV", "development");
    expect(deliveryReportUrl(id)).toBeNull();
    vi.unstubAllEnvs();
  });
});
