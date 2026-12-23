import { describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./05-fake-supabase";

// Agent 05: phone numbers are private (Agent 14 locks them from member reads).
// Task texts must read them with the server's key, so they keep working once
// a signed-in member's client can no longer see phone numbers.

const ORG = "11111111-1111-4111-8111-111111111111";
const service = createFakeSupabase({
  member_profiles: [{ id: "m1", org_id: ORG, user_id: "u1", full_name: "Assignee", phone: "+15550000001" }],
  organizations: [{ id: ORG, name: "Phi Test" }],
});
const sendMassSms = vi.fn(async (recipients: Array<{ phone: string }>) => recipients.map(() => ({ sid: "SM1", status: "queued" })));

vi.mock("@/lib/supabase/server", () => ({ createServiceClient: async () => service.client, createClient: vi.fn() }));
vi.mock("@/lib/integrations", () => ({ isTwilioConfigured: () => true, isResendConfigured: () => false }));
vi.mock("@/lib/twilio", () => ({ sendMassSms, isOrgInQuietHours: async () => false }));

const { notifyTaskAssigneesViaSms } = await import("@/lib/task-sms");

describe("task texts and private phone numbers", () => {
  it("still reach the assignee when the caller cannot read phone numbers", async () => {
    // The signed-in officer's own client: phone hidden, as after the lock.
    const userClient = createFakeSupabase({
      member_profiles: [{ id: "m1", org_id: ORG, user_id: "u1", full_name: "Assignee", phone: null }],
      task_assignees: [{ task_id: "t1", member_id: "m1", user_id: "u1" }],
      tasks: [{ id: "t1", assigned_to: null }],
      audit_logs: [],
    });
    const r = await notifyTaskAssigneesViaSms(userClient.client, { orgId: ORG, taskId: "t1", title: "Set up chairs" });
    expect(r.sent).toBe(1);
    expect(sendMassSms.mock.calls[0][0]).toEqual([{ phone: "+15550000001", name: "Assignee" }]);
  });

  it("reads only this chapter's assignees", async () => {
    sendMassSms.mockClear();
    const userClient = createFakeSupabase({ task_assignees: [{ task_id: "t2", member_id: "m-other", user_id: null }], tasks: [], audit_logs: [] });
    const r = await notifyTaskAssigneesViaSms(userClient.client, { orgId: ORG, taskId: "t2", title: "x" });
    expect(r.sent).toBe(0);
    expect(sendMassSms).not.toHaveBeenCalled();
  });
});
