/**
 * The full fake chapter for the browser tests (#334): 148 people, two semesters
 * of dues, 100 events, a suspended member and a second chapter.
 *
 * Only a plan and the writes for it. It is run by `seed-test-chapter.mjs --local
 * --full`, after that script's guards, and through its guarded connection.
 * Every row has a fixed id, so running it twice makes nothing new.
 */
import { createHash } from "node:crypto";

export const FULL_FLAG = "--full";
export const CHAPTER_SIZE = 148;
export const EVENT_COUNT = 100;
export const NEXT_EVENT = "Test chapter meeting, the next one";
const EMAIL_DOMAIN = "example.test";
const DAY_MS = 86_400_000;

export const SECOND_CHAPTER = {
  seedKey: "touse-seed-second",
  short: "second",
  name: "Second Test Chapter (fake data)",
  type: "sorority",
  campus: "Example University",
  councilOrLeague: "Test Council",
  roles: ["owner", "president", "general_member"],
  extraSettings: {},
};

/** Always the same id for the same thing. */
export function fixedId(what) {
  const h = createHash("sha256").update(`touse-seed:${what}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const SUSPENDED = {
  email: `seed.chapter.suspended@${EMAIL_DOMAIN}`,
  fullName: "Test Chapter Suspended",
  role: "general_member",
  status: "suspended",
};

/** Everyone the chapter has on top of the one login for each role, up to 148 people. */
export function extraMembers(roleLogins) {
  const people = [SUSPENDED];
  for (let n = 1; roleLogins + people.length < CHAPTER_SIZE; n += 1) {
    const number = String(n).padStart(3, "0");
    people.push({
      email: `seed.chapter.member-${number}@${EMAIL_DOMAIN}`,
      fullName: `Test Member ${number}`,
      role: "general_member",
      status: "active",
    });
  }
  return people;
}

export function secondChapterLogins() {
  return SECOND_CHAPTER.roles.map((role) => ({
    seedKey: SECOND_CHAPTER.seedKey,
    orgShort: SECOND_CHAPTER.short,
    role,
    email: `seed.second.${role.replace(/_/g, "-")}@${EMAIL_DOMAIN}`,
    fullName: `Second Chapter ${role.replace(/_/g, " ")}`,
  }));
}

const dateKey = (now, days) => new Date(now + days * DAY_MS).toISOString().slice(0, 10);

/**
 * Last semester is paid. This semester's $500 is paid, part paid or open, by
 * turns. The general member has paid $200, so their own page has a known sum.
 * Nothing is overdue, so no reminder or late fee changes the totals.
 */
export function plannedCharges(members, orgId, now = Date.now()) {
  return members.flatMap((member, i) => {
    const paid = member.known ? 200 : [500, 200, 0][i % 3];
    const both = { org_id: orgId, member_id: member.id, method: "cash" };
    return [
      {
        ...both, id: fixedId(`dues-last-${member.id}`), amount: 400, paid_amount: 400, status: "paid",
        due_date: dateKey(now, -150), paid_at: new Date(now - 150 * DAY_MS).toISOString(), notes: "Last semester dues",
      },
      {
        ...both, id: fixedId(`dues-now-${member.id}`), amount: 500, paid_amount: paid,
        status: paid === 500 ? "paid" : paid > 0 ? "partial" : "pending",
        due_date: dateKey(now, 21), paid_at: null, notes: "This semester dues",
      },
    ];
  });
}

export function owed(charges) {
  return charges.reduce((sum, c) => sum + c.amount - c.paid_amount, 0);
}

/** One event a day: 70 behind us and 30 ahead. None needs a risk approval. */
export function plannedEvents(orgId, now = Date.now()) {
  const evening = new Date(now);
  evening.setUTCHours(23, 0, 0, 0);
  return Array.from({ length: EVENT_COUNT }, (_, i) => {
    const day = i - 70;
    const starts = evening.getTime() + (day >= 0 ? day + 1 : day) * DAY_MS;
    return {
      id: fixedId(`event-${i}`),
      org_id: orgId,
      title: day === 0 ? NEXT_EVENT : `Test chapter meeting ${String(i + 1).padStart(3, "0")}`,
      type: "chapter_meeting",
      location: "Test Hall",
      starts_at: new Date(starts).toISOString(),
      ends_at: new Date(starts + 2 * 3_600_000).toISOString(),
      status: day < 0 ? "past" : "upcoming",
    };
  });
}

async function inBatches(items, size, run) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(run));
}

const NOT_PAYING = ["alumni", "parent", "university_admin", "advisor"];

/**
 * @param {{ db: any, chapterId: string, secondId: string, roleLogins: number, ensurePerson: (orgId: string, login: any) => Promise<void>, log?: (line: string) => void }} input
 */
export async function seedFullChapter({ db, chapterId, secondId, roleLogins, ensurePerson, log = () => {} }) {
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`Could not save ${what}: ${error.message}`);
    return data;
  };
  await inBatches(extraMembers(roleLogins), 8, (person) => ensurePerson(chapterId, person));
  for (const login of secondChapterLogins()) await ensurePerson(secondId, login);

  const roster = must(await db.from("member_profiles").select("id, email, role").eq("org_id", chapterId).order("email"), "the roster");
  // Alumni, parents, advisors and university staff don't pay dues.
  const paying = roster
    .filter((m) => !NOT_PAYING.includes(m.role))
    .map((m) => ({ id: m.id, known: m.email === `seed.chapter.general-member@${EMAIL_DOMAIN}` }));
  const charges = plannedCharges(paying, chapterId);
  must(await db.from("payments").upsert(charges, { onConflict: "id" }), "the dues");
  const events = plannedEvents(chapterId);
  must(await db.from("events").upsert(events, { onConflict: "id" }), "the events");
  log(`Full chapter: ${roster.length} people, ${charges.length} charges with $${owed(charges)} open, ${events.length} events, and ${SECOND_CHAPTER.name}.`);
}
