import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { ORG, request, signInAs } from "./02-route-access";
import { textConsentLine, textConsentOf } from "@/lib/pnm-text-consent";

/** The record of a recruit's text consent. The database keeps when and who (talan_4_text_consent.test.sql). */
let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient(db, "user"), createServiceClient: async () => fakeClient(db, "service") }));
const { PATCH, POST } = await import("@/app/api/pnm/route");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = createFakeDb();
  signInAs(db, "recruitment_chair");
  db.tables.pnm_leads = [{ id: "p1", org_id: ORG, full_name: "Sam", phone: "5550002222", communication_consent: false, opted_out: false }];
});

describe("recording consent", () => {
  it("needs to say how they agreed", async () => {
    expect((await PATCH(request("PATCH", { id: "p1", communicationConsent: true }))).status).toBe(400);
    expect((await PATCH(request("PATCH", { id: "p1", communicationConsent: true, consentSource: "guess" }))).status).toBe(400);
    expect((await POST(request("POST", { orgId: ORG, fullName: "Al", communicationConsent: true }))).status).toBe(400);
    expect(writesTo(db, "pnm_leads")).toEqual([]);
  });
  it("saves how, and leaves when and who to the database", async () => {
    expect((await PATCH(request("PATCH", { id: "p1", communicationConsent: true, consentSource: "in_person" }))).status).toBe(200);
    expect(writesTo(db, "pnm_leads")[0].values).toEqual({ communication_consent: true, consent_source: "in_person" });
    expect((await PATCH(request("PATCH", { id: "p1", communicationConsent: false }))).status).toBe(200);
    expect(writesTo(db, "pnm_leads")[1].values).toEqual({ communication_consent: false, consent_source: null });
  });
});

describe("what the recruit's page says", () => {
  const lead = { phone: "5550002222", communication_consent: true, consent_timestamp: "2026-12-03T18:00:00Z", consent_source: "interest_form", consent_recorded_by_name: null, opted_out: false };
  it.each([
    [{}, "yes", "Agreed to texts Dec 3, 2026, on the interest form"],
    [{ consent_source: "in_person", consent_recorded_by_name: "Pat Lee" }, "yes", "Agreed to texts Dec 3, 2026, in person. Recorded by Pat Lee"],
    [{ consent_source: "manual_entry" }, "yes", "Agreed to texts Dec 3, 2026, told an officer"],
    [{ communication_consent: false }, "no", "Hasn't agreed to texts"],
    [{ consent_source: null }, "no", "Hasn't agreed to texts"],
    [{ opted_out: true }, "stopped", "Asked for no more texts"],
    [{ phone: null }, "no_phone", "No phone number"],
  ])("%j", (over, state, line) => {
    expect(textConsentOf({ ...lead, ...over })).toBe(state);
    expect(textConsentLine({ ...lead, ...over }, "America/Chicago")).toBe(line);
  });
});
