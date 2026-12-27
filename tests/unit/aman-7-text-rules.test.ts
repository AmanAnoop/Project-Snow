import { beforeEach, describe, expect, it, vi } from "vitest";

// Fakes for the outside world: Twilio, platform settings and the database.
const sent: Array<{ to: string; body: string }> = [];
const db = {
  optOuts: new Set<string>(),
  optOutError: null as null | { code: string },
  quota: true as boolean,
  /** Numbers of recruits who haven't agreed to texts. */
  noConsent: new Set<string>(),
  consentError: null as null | { code: string },
  timezone: "America/Chicago" as string | null,
  orgLookupThrows: false,
};
let configured = true;
/** Real rules, except while a route test sends "now". */
const { quietHours } = vi.hoisted(() => ({ quietHours: vi.fn() }));

vi.mock("twilio", () => ({
  default: () => ({
    messages: { create: vi.fn(async (msg: { to: string; body: string }) => { sent.push(msg); return { sid: "SM1", status: "queued" }; }) },
  }),
}));
vi.mock("@/lib/integrations", () => ({ isTwilioConfigured: () => configured }));
vi.mock("@/lib/platform-secrets", () => ({
  ensurePlatformSecretsLoaded: async () => {},
  getPlatformSecretSync: (key: string) => ({ TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_PHONE_NUMBER: "+15550001111" } as Record<string, string>)[key],
}));
vi.mock("@/lib/supabase/public-config", () => ({ publicAppUrl: (p: string) => `https://app.example${p}` }));
const saved: Array<{ table: string; rows: unknown }> = [];
vi.mock("@/lib/api-org-role", async (real) => ({ ...(await real<object>()), requireAnyPermission: async () => null }));
vi.mock("@/lib/quiet-hours", async (real) => ({ ...(await real<object>()), isWithinQuietHours: quietHours }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async (fn: string) => ({ data: fn === "effective_permissions" ? ["send_mass_texts"] : true, error: null }),
    from: (table: string) => {
      const q = {
        select: () => q, eq: () => q, in: async () => ({ data: [{ id: "p1", phone: "5550003333", full_name: "Sam", communication_consent: true, opted_out: false }], error: null }),
        insert: async (rows: unknown) => { saved.push({ table, rows }); return { error: null }; },
        maybeSingle: async () => ({ data: { name: "Alpha" }, error: null }), single: async () => ({ data: { name: "Alpha" }, error: null }),
      };
      return q;
    },
  }),
  createServiceClient: async () => {
    if (db.orgLookupThrows) throw new Error("database unreachable");
    return {
      rpc: async (fn: string, args: { p_phone?: string }) => (fn === "may_text_recruit"
        ? { data: db.consentError ? null : !db.noConsent.has(args.p_phone!), error: db.consentError }
        : { data: db.quota, error: null }),
      from: (table: string) => {
        const filters: Record<string, string> = {};
        const q = {
          select: () => q,
          eq: (col: string, val: string) => { filters[col] = val; return q; },
          maybeSingle: async () => {
            if (table === "sms_opt_outs") {
              if (db.optOutError) return { data: null, error: db.optOutError };
              return { data: db.optOuts.has(filters.phone) ? { phone: filters.phone } : null, error: null };
            }
            if (table === "organizations") return { data: { timezone: db.timezone }, error: null };
            return { data: null, error: null };
          },
        };
        return q;
      },
    };
  },
}));

const { POST: sendNow } = await import("@/app/api/twilio/send/route");
const { plainTextError, wasSkipped } = await import("@/lib/notifications");
const { sendSms, sendMassSms, isOptIn, isOptOut, isHelpRequest, isOrgInQuietHours } = await import("@/lib/twilio");

const realQuietHours = (await vi.importActual<typeof import("@/lib/quiet-hours")>("@/lib/quiet-hours")).isWithinQuietHours;

beforeEach(() => {
  quietHours.mockImplementation(realQuietHours);
  sent.length = 0;
  db.optOuts = new Set();
  db.optOutError = null;
  db.quota = true;
  db.noConsent = new Set();
  db.consentError = null;
  saved.length = 0;
  db.timezone = "America/Chicago";
  db.orgLookupThrows = false;
  configured = true;
});

describe("recruits who haven't agreed to texts", () => {
  it("get none, whoever sends it", async () => {
    db.noConsent.add("+15550002222");
    const r = await sendSms("(555) 000-2222", "Rush starts tonight", { orgId: "o1" });
    expect(r).toEqual({ sid: "", status: "no_consent", error: "This recruit hasn't agreed to get texts." });
    const many = await sendMassSms([{ phone: "5550002222", name: "Sam" }, { phone: "5550003333", name: "Alex" }], "Hi", undefined, { orgId: "o1" });
    expect(many.map((x) => x.status)).toEqual(["no_consent", "queued"]);
    expect(sent.map((m) => m.to)).toEqual(["+15550003333"]);
  });

  it.each([["the database is down", "57014"], ["the check isn't there yet, during a release", "PGRST202"]])("nothing goes out when %s, and it can be tried again", async (_what, code) => {
    db.consentError = { code };
    expect(await sendSms("5550003333", "x", { orgId: "o1" })).toEqual({ sid: "", status: "try_again", error: "We couldn't check whether this person agreed to texts. Nothing was sent. Try again in a few minutes." });
    expect(wasSkipped("try_again")).toBe(false);
    expect(plainTextError("try_again")).toContain("Try again");
    expect(sent).toHaveLength(0);
  });

  it("sending now answers that it can be tried again, and records nothing as sent", async () => {
    quietHours.mockReturnValue(false);
    const send = () => sendNow(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: "o1", recipients: [{ phone: "5550003333", name: "Sam" }], body: "Rush tonight" }) }));
    db.consentError = { code: "PGRST202" };
    const res = await send();
    expect([res.status, (await res.json()).error]).toEqual([503, "We couldn't check whether these people agreed to texts. Nothing was sent. Try again in a few minutes."]);
    expect(sent).toHaveLength(0);
    expect(saved).toEqual([]);
    db.consentError = null;
    expect((await send()).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(saved.map((s) => s.table)).toEqual(["audit_logs", "pnm_texts"]);
  });

  it("are shown as skipped, with the reason", () => {
    expect(plainTextError("no_consent")).toBe("This recruit hasn't agreed to get texts.");
    expect(wasSkipped("no_consent") && wasSkipped("opted_out")).toBe(true);
    expect(wasSkipped("failed")).toBe(false);
  });
});

describe("text opt-outs", () => {
  it("never texts a number that replied STOP", async () => {
    db.optOuts.add("+15550002222");
    const r = await sendSms("(555) 000-2222", "Meeting at 7", { orgName: "Alpha Beta" });
    expect(r.status).toBe("opted_out");
    expect(sent).toHaveLength(0);
  });

  it("skips only the opted-out people in a group text", async () => {
    db.optOuts.add("+15550002222");
    const r = await sendMassSms([{ phone: "5550002222", name: "Sam" }, { phone: "5550003333", name: "Alex" }], "Hi {{name}}");
    expect(r.map((x) => x.status)).toEqual(["opted_out", "queued"]);
    expect(sent.map((m) => m.to)).toEqual(["+15550003333"]);
    expect(sent[0].body).toContain("Hi Alex");
  });

  it("sends nothing when the opt-out list can't be read", async () => {
    db.optOutError = { code: "57014" };
    const r = await sendSms("5550003333", "Meeting at 7");
    expect(r.status).toBe("opted_out");
    expect(sent).toHaveLength(0);
  });

  it("tells every text how to opt out", async () => {
    await sendSms("5550003333", "Meeting at 7", { orgName: "Alpha Beta" });
    expect(sent[0].body).toBe("Alpha Beta: Meeting at 7 Reply STOP to opt out.");
  });

  it("refuses a number it can't read, and sends nothing when texting isn't set up", async () => {
    expect((await sendSms("12", "x")).status).toBe("failed");
    configured = false;
    expect((await sendSms("5550003333", "x")).error).toBe("Texting is not configured yet.");
    expect(sent).toHaveLength(0);
  });

  it("stops at the chapter's daily limit", async () => {
    db.quota = false;
    const r = await sendSms("5550003333", "x", { orgId: "o1" });
    expect(r.status).toBe("limit_reached");
    expect(sent).toHaveLength(0);
  });

  it.each(["STOP", " stop ", "Unsubscribe", "cancel", "END", "quit", "stopall"])("reads %j as an opt-out", (word) => {
    expect(isOptOut(word)).toBe(true);
  });

  it("does not treat ordinary replies as opt-outs", () => {
    for (const word of ["stop by later", "don't stop", "ok", ""]) expect(isOptOut(word)).toBe(false);
  });

  it("reads START, UNSTOP and YES as opting back in, and HELP as a help request", () => {
    expect(["START", "unstop", "Yes"].every(isOptIn)).toBe(true);
    expect(isOptIn("yes please")).toBe(false);
    expect(isHelpRequest("help")).toBe(true);
    expect(isHelpRequest("INFO")).toBe(true);
  });
});

describe("quiet hours for a chapter", () => {
  // 2027-01-15 is standard time: Chicago is UTC-6.
  const utc = (h: number) => new Date(Date.UTC(2027, 0, 15, h));

  it("uses the chapter's own time zone", async () => {
    expect(await isOrgInQuietHours("o1", utc(3))).toBe(true); // 9pm Chicago
    expect(await isOrgInQuietHours("o1", utc(2))).toBe(false); // 8pm Chicago
    expect(await isOrgInQuietHours("o1", utc(15))).toBe(false); // 9am Chicago
  });

  it("uses the cautious both-coasts check when the chapter has no zone", async () => {
    db.timezone = null;
    expect(await isOrgInQuietHours("o1", utc(15))).toBe(true); // 10am New York, 7am Los Angeles
    expect(await isOrgInQuietHours("o1", utc(19))).toBe(false); // 2pm New York, 11am Los Angeles
  });

  it("still keeps quiet hours when the chapter can't be looked up", async () => {
    db.orgLookupThrows = true;
    expect(await isOrgInQuietHours("o1", utc(15))).toBe(true);
  });
});
