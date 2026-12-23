import { beforeEach, describe, expect, it, vi } from "vitest";

const award = vi.fn();
vi.mock("@/lib/attendance-points", () => ({ awardCheckInPoints: (...args: unknown[]) => award(...args) }));

import { doorCheckIn } from "@/app/api/events/checkin/door-check-in";

const input = {
  orgId: "org", eventId: "event", eventType: "chapter_meeting",
  kind: "member" as const, target: "m1", method: "manual" as const, actorId: "u1",
};

function db(answer: { data?: unknown; error?: unknown }) {
  const rpc = vi.fn(async () => ({ data: answer.data ?? null, error: answer.error ?? null }));
  return { client: { rpc } as never, rpc };
}

beforeEach(() => {
  award.mockReset().mockResolvedValue({ awarded: true, points: 2 });
});

describe("door check-in", () => {
  it("awards points to the phone that checked the person in", async () => {
    const { client, rpc } = db({ data: { result: "checked_in", kind: "rsvp", id: "r1", member_id: "m1", name: "Jake", checked_in_at: "2026-12-22T03:42:00Z" } });
    const result = await doorCheckIn(client, input);
    expect(rpc).toHaveBeenCalledWith("event_door_check_in", { p_event_id: "event", p_kind: "member", p_target: "m1", p_method: "manual" });
    expect(result).toMatchObject({ result: "checked_in", pointsAwarded: 2, name: "Jake" });
    expect(award).toHaveBeenCalledTimes(1);
  });

  it("tells a second phone when they were checked in, and awards nothing", async () => {
    const { client } = db({ data: { result: "already", kind: "rsvp", id: "r1", member_id: "m1", name: "Jake", checked_in_at: "2026-12-22T03:42:00Z" } });
    const result = await doorCheckIn(client, input);
    expect(result).toMatchObject({ result: "already", checkedInAt: "2026-12-22T03:42:00Z", pointsAwarded: 0 });
    expect(award).not.toHaveBeenCalled();
  });

  it("does not award points for a recruit or a guest", async () => {
    const { client } = db({ data: { result: "checked_in", kind: "pnm", id: "p1", name: "Pat" } });
    await doorCheckIn(client, { ...input, kind: "pnm", target: "p1" });
    expect(award).not.toHaveBeenCalled();
  });

  it("never reports success when the save failed", async () => {
    const { client } = db({ error: { code: "42501", message: "Only chapter officers can check people in." } });
    await expect(doorCheckIn(client, input)).rejects.toMatchObject({ code: "42501" });
    const empty = db({ data: null });
    await expect(doorCheckIn(empty.client, input)).rejects.toThrow();
  });
});
