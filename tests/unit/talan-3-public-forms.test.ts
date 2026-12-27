import { crc32, deflateSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMoneyDb, moneyClient, rows, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));

import { POST } from "@/app/api/forms/responses/public/route";
import { GET } from "@/app/api/forms/share/route";
import { isPublicFormClosed, MAX_SIGNATURE, MAX_SUBMISSION_BYTES, readTextUpTo } from "@/lib/form-public";
import { addDaysToKey, todayInZone } from "@/lib/datetime";

const TOKEN = "abcdef0123456789abcdef01";
const ZONE = "America/Los_Angeles";
const START = Buffer.from("\x89PNG\r\n\x1a\n", "latin1");
const chunk = (type: string, content: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), content]);
  const size = Buffer.alloc(4), check = Buffer.alloc(4);
  size.writeUInt32BE(content.length);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, check]);
};
const url = (file: Buffer, type = "png") => `data:image/${type};base64,${file.toString("base64")}`;
/** A PNG like the pad's: see-through, with a line of `ink` across it. */
function png({ ink = 200, width = 40, height = 20, rows = height, side = width }: { ink?: number; width?: number; height?: number; rows?: number; side?: number } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const pixels = Buffer.alloc((1 + width * 4) * rows);
  if (ink) pixels.fill(ink, (1 + width * 4) * 10 + 1, (1 + width * 4) * 11);
  return Buffer.concat([START, chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}
const WHOLE = png();
const SIGNED = url(WHOLE);
const OTHER = url(png({ ink: 90 }));
const changed = (at: number) => { const file = Buffer.from(WHOLE); file[at] ^= 1; return file; };
const FIELDS = [
  { id: "1", label: "Full name", type: "text", required: true },
  { id: "2", label: "I agree", type: "checkbox", required: true },
  { id: "3", label: "Notes", type: "textarea", required: false },
  { id: "4", label: "Bringing a guest", type: "checkbox", required: false },
  { id: "5", label: "Guest name", type: "text", required: true, showWhen: { fieldId: "4", equals: true } },
];
const GOOD = { "1": "Pat Doe", "2": true };

let caller = 0;
const form = () => rows(db, "forms")[0];
const saved = () => rows(db, "form_responses");
function send(over: Record<string, unknown> = {}, raw?: BodyInit) {
  caller += 1;
  return POST(new Request("https://t.test/api/forms/responses/public", {
    method: "POST",
    headers: { "x-forwarded-for": `10.0.${Math.floor(caller / 250)}.${caller % 250}` },
    body: raw ?? JSON.stringify({ token: TOKEN, formRevision: "r1", submitterName: "Pat Doe", submitterEmail: "", responses: GOOD, ...over }),
  }));
}
async function refused(res: Response, status: number, words: RegExp) {
  expect(res.status).toBe(status);
  expect((await res.json()).error).toMatch(words);
  expect(saved()).toHaveLength(0);
}

beforeEach(() => {
  db = createMoneyDb();
  rows(db, "forms").push({ id: "f1", org_id: "o1", title: "Guest form", fields: FIELDS, due_date: null, revision: "r1", share_token: TOKEN, organizations: { timezone: ZONE } });
});

describe("closing date", () => {
  it("lasts through the due date in the chapter's time zone", () => {
    const lateEvening = new Date("2027-01-06T05:00:00Z"); // 9 pm on the 5th in Los Angeles
    expect(isPublicFormClosed("2027-01-05", ZONE, lateEvening)).toBe(false);
    expect(isPublicFormClosed("2027-01-05", "UTC", lateEvening)).toBe(true);
    expect(isPublicFormClosed("2027-01-05", ZONE, new Date("2027-01-06T08:00:00Z"))).toBe(true);
    expect(isPublicFormClosed(null, ZONE)).toBe(false);
  });

  it("refuses answers sent straight to the server after it", async () => {
    form().due_date = addDaysToKey(todayInZone(ZONE), -1);
    await refused(await send(), 410, /closed/);
  });

  it("takes answers on the last day and when there is no date", async () => {
    expect((await send()).status).toBe(201);
    form().due_date = todayInZone(ZONE);
    expect((await send()).status).toBe(201);
    expect(saved()).toHaveLength(2);
  });

  it("tells a visitor the form is closed and leaves the questions out", async () => {
    const view = () => GET(new Request(`https://t.test/api/forms/share?token=${TOKEN}`));
    expect((await (await view()).json()).form.fields).toHaveLength(5);
    form().due_date = "2020-01-01";
    const res = await view();
    expect(res.status).toBe(410);
    const body = await res.json();
    expect(body.error).toMatch(/closed/);
    expect(body.form).toBeUndefined();
  });
});

describe("required questions", () => {
  it.each([
    ["nothing", {}, /Full name, I agree/],
    ["blank text", { ...GOOD, "1": "   " }, /Full name/],
    ["an unticked box", { ...GOOD, "2": false }, /I agree/],
    ["a question that appeared", { ...GOOD, "4": true }, /Guest name/],
  ])("refuses %s", async (_name, responses, words) => refused(await send({ responses }), 400, words));

  it("needs a drawn signature", async () => {
    form().fields = [{ id: "s", label: "Signature", type: "signature", required: true }];
    await refused(await send({ responses: { s: "Pat" } }), 400, /Signature/);
    expect((await send({ responses: { s: SIGNED } })).status).toBe(201);
    expect(saved()[0].signature).toBe(SIGNED);
  });

  it.each([
    ["only the start of a picture", "data:image/png;base64,"],
    ["a few characters", "data:image/png;base64,AAAA"],
    ["a picture cut off in the pixels", url(WHOLE.subarray(0, 60))],
    ["a picture missing its last byte", url(WHOLE.subarray(0, -1))],
    ["a picture without its end marker", url(WHOLE.subarray(0, -12))],
    ["a whole start with the rest made up", url(Buffer.concat([WHOLE.subarray(0, 33), Buffer.alloc(80, 7)]))],
    ["a picture with something added", url(Buffer.concat([WHOLE, Buffer.from("more")]))],
    ["a picture changed on the way", url(changed(45))],
    ["fewer pixels than it says", url(png({ rows: 12 }))],
    ["more pixels than it says", url(png({ rows: 30 }))],
    ["an enormous picture in a small file", url(png({ side: 60_000 }))],
    ["an empty pad", url(png({ ink: 0 }))],
    ["something else called a picture", url(Buffer.from("Not a picture".repeat(10)))],
    ["a kind the pad doesn't make", url(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(90, 1)]), "jpeg")],
    ["broken text", `${SIGNED}*`],
    ["text with a character left out", SIGNED.slice(0, 80) + SIGNED.slice(81)],
  ])("doesn't take %s for a signature", async (_what, value) => {
    for (const required of [true, false]) {
      form().fields = [{ id: "3", label: "Electronic signature", type: "signature", required }];
      await refused(await send({ responses: { "3": value } }), 400, /Electronic signature/);
    }
  });

  it("keeps the signature of a built-in form, whose questions are numbered", async () => {
    // The ids the Forms page gives its ready-made forms, as text and as numbers.
    for (const id of ["3", "6", 6]) {
      form().fields = [{ id: "1", label: "Full name", type: "text", required: true }, { id, label: "Signature", type: "signature", required: true }];
      expect((await send({ responses: { "1": "Pat", [id]: SIGNED } })).status).toBe(201);
    }
    expect(saved().map((row) => row.signature)).toEqual([SIGNED, SIGNED, SIGNED]);
  });

  it("goes by the answer when a separate signature is missing or different", async () => {
    form().fields = [{ id: "3", label: "Electronic signature", type: "signature", required: true }];
    for (const signature of [undefined, null, "", OTHER, "data:image/png;base64,"]) expect((await send({ responses: { "3": SIGNED }, signature })).status).toBe(201);
    expect(new Set(saved().map((row) => row.signature))).toEqual(new Set([SIGNED]));
    db.tables.form_responses = [];
    await refused(await send({ responses: {}, signature: SIGNED }), 400, /Electronic signature/);
  });

  it("keeps a signature only when the form was asking for one", async () => {
    form().fields = [
      { id: "guest", label: "Bringing a guest", type: "checkbox" },
      { id: "signature", label: "Signature", type: "signature", showWhen: { fieldId: "guest", equals: true } },
    ];
    await send({ responses: { guest: true, signature: SIGNED }, signature: SIGNED });
    await send({ responses: { guest: false, signature: SIGNED }, signature: SIGNED });
    form().fields = [{ id: "guest", label: "Bringing a guest", type: "checkbox" }];
    await send({ responses: { guest: true }, signature: SIGNED });
    expect(saved().map((row) => row.signature)).toEqual([SIGNED, null, null]);
  });

  it("needs a name", async () => {
    await refused(await send({ submitterName: "  " }), 400, /name/);
    await refused(await send({ submitterName: undefined }), 400, /name/);
  });

  it("saves only the questions that were on the form and on screen", async () => {
    expect((await send({ responses: { ...GOOD, "5": "Old guest", extra: "x", _submitter_name: "Someone else" } })).status).toBe(201);
    expect(saved()[0].responses).toEqual({ ...GOOD, _submitter_name: "Pat Doe", _submitter_email: null });
  });
});

describe("size limits", () => {
  it.each([
    ["short answer", { responses: { ...GOOD, "1": "a".repeat(1_001) } }, /1,000 characters or fewer: Full name/],
    ["long answer", { responses: { ...GOOD, "3": "a".repeat(10_001) } }, /10,000 characters or fewer: Notes/],
    ["name", { submitterName: "a".repeat(121) }, /name/],
    ["email", { submitterEmail: "a".repeat(255) }, /email/],
    ["list", { responses: { ...GOOD, "3": ["a"] } }, /not valid/],
  ])("refuses a %s over the limit", async (_name, over, words) => refused(await send(over), 400, words));

  it("refuses a signature over the limit", async () => {
    form().fields = [{ id: "3", label: "Electronic signature", type: "signature", required: true }];
    await refused(await send({ responses: { "3": `data:image/png;base64,${"A".repeat(MAX_SIGNATURE)}` } }), 400, /too large/);
  });

  it("refuses a whole submission over the limit, and anything unreadable", async () => {
    await refused(await send({}, "a".repeat(MAX_SUBMISSION_BYTES + 1)), 413, /too large/);
    await refused(await send({}, "not json"), 400, /not valid/);
  });

  it("stops reading once past the limit when no length is given", async () => {
    let sent = 0;
    const stream = new ReadableStream({ pull(c) { sent += 1; c.enqueue(new Uint8Array(1_000)); } });
    const request = new Request("https://t.test", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    expect(await readTextUpTo(request, 5_000)).toBeNull();
    expect(sent).toBeLessThan(10);
  });
});

it("answers in plain words when the form can't be looked up", async () => {
  await refused(await send({ token: "zzzzzzzzzzzzzzzz" }), 404, /invalid or has been removed/);
  db.failOn.add("forms.select");
  const res = await send();
  expect(res.status).toBe(500);
  expect((await res.json()).error).toBe("Something went wrong. Try again.");
});

it("slows repeated submissions from one address", async () => {
  const again = () => POST(new Request("https://t.test/x", { method: "POST", headers: { "x-forwarded-for": "10.9.9.9" }, body: "{}" }));
  for (let i = 0; i < 10; i += 1) expect((await again()).status).toBe(400);
  expect((await again()).status).toBe(429);
});
