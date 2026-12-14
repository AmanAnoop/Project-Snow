import { describe, expect, it } from "vitest";
import {
  createChapterCheckInToken,
  createRotatingTicketToken,
  ticketTimeWindow,
  verifyChapterCheckInToken,
  verifyRotatingTicketToken,
} from "@/lib/event-ticket-token";

const USER = "11111111-1111-1111-1111-111111111111";
const EVENT = "22222222-2222-2222-2222-222222222222";

describe("rotating member ticket", () => {
  it("verifies a fresh ticket and returns who and which event", () => {
    const result = verifyRotatingTicketToken(createRotatingTicketToken(USER, EVENT));
    expect(result).toMatchObject({ valid: true, userId: USER, eventId: EVENT });
  });

  it("rejects a ticket from an old time window (screenshot replay)", () => {
    const old = createRotatingTicketToken(USER, EVENT, ticketTimeWindow() - 10);
    expect(verifyRotatingTicketToken(old)).toMatchObject({ valid: false, reason: "expired" });
  });

  it("rejects a ticket whose payload was changed", () => {
    const [, signature] = createRotatingTicketToken(USER, EVENT).split(".");
    const forgedPayload = Buffer.from(`someone-else:${EVENT}:${ticketTimeWindow()}`).toString("base64url");
    expect(verifyRotatingTicketToken(`${forgedPayload}.${signature}`)).toMatchObject({ valid: false, reason: "bad_signature" });
  });

  it("rejects malformed input", () => {
    expect(verifyRotatingTicketToken("garbage").valid).toBe(false);
    expect(verifyRotatingTicketToken("").valid).toBe(false);
  });
});

describe("chapter check-in code", () => {
  it("verifies for its own event only", () => {
    const token = createChapterCheckInToken(EVENT);
    expect(verifyChapterCheckInToken(token, EVENT)).toBe(true);
    expect(verifyChapterCheckInToken(token, "33333333-3333-3333-3333-333333333333")).toBe(false);
  });

  it("expires after its window", () => {
    const stale = createChapterCheckInToken(EVENT, Math.floor(Date.now() / (5 * 60 * 1000)) - 5);
    expect(verifyChapterCheckInToken(stale, EVENT)).toBe(false);
  });
});
