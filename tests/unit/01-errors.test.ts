import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dbError } from "@/lib/api/errors";
import { plainError } from "@/lib/api/plain-error";

const log = vi.spyOn(console, "error");
beforeEach(() => { log.mockReset().mockImplementation(() => {}); });
afterEach(() => { log.mockReset(); });

const technical = /relation|column|constraint|policy|violates|null value|schema|_/i;

describe("plainError", () => {
  it.each([
    ["42501", 'new row violates row-level security policy for table "payments"', 403],
    ["42501", "permission denied for table payments", 403],
    ["23505", 'duplicate key value violates unique constraint "org_members_pkey"', 409],
    ["23503", 'insert or update on table "tasks" violates foreign key constraint "tasks_org_fk"', 409],
    ["23514", 'new row for relation "payments" violates check constraint "amount_positive"', 400],
    ["23502", 'null value in column "org_id" violates not-null constraint', 400],
    ["22P02", 'invalid input syntax for type uuid: "x"', 400],
    ["PGRST116", "JSON object requested, multiple (or no) rows returned", 404],
    ["P0002", "vote not found", 404],
    ["42703", 'column "foo" does not exist', 500],
    ["P0001", "membership_removed", 500],
  ])("hides the raw text of %s (%s)", (code, message, status) => {
    const result = plainError({ code, message });
    expect(result.status).toBe(status);
    expect(result.message).not.toContain(message);
    expect(result.message).not.toMatch(technical);
  });

  it.each([
    ["42501", "You can't approve your own reimbursement.", 403],
    ["23514", "Add a receipt before approving.", 400],
    ["P0001", "Can't approve yet. Still needed: Emergency plan.", 400],
    ["P0001", 'Can\'t approve yet. Still needed: Alcohol policy reviewed with attendees, "Wet/dry" sign.', 400],
  ])("keeps a sentence our own database rules wrote for people (%s)", (code, message, status) => {
    expect(plainError({ code, message })).toEqual({ message, status });
  });

  it("uses the caller's sentence for an unknown failure", () => {
    expect(plainError(new Error("ECONNREFUSED 10.0.0.1"), "Couldn't load dues. Try again.")).toEqual({
      message: "Couldn't load dues. Try again.", status: 500,
    });
    expect(plainError(null).status).toBe(500);
  });
});

describe("dbError", () => {
  it("logs the detail and answers with the plain sentence", async () => {
    const res = dbError({ code: "42703", message: 'column "foo" does not exist' }, { where: "payments.list", fallback: "Couldn't load dues. Try again." });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't load dues. Try again." });
    expect(JSON.stringify(log.mock.calls)).toContain("payments.list");
    expect(JSON.stringify(log.mock.calls)).toContain("42703");
  });

  it("does not log row values, which can hold personal details", () => {
    dbError({ code: "23505", message: "duplicate key", details: "Key (email)=(sam@example.edu) already exists." }, { where: "members.add" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("sam@example.edu");
  });
});
