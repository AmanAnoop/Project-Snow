/**
 * What an event needs, worked out from its type and risk context: the risk
 * checklist (lib/risk-model.ts), tasks with deadlines counted back from the
 * start, the forms members must sign, and a starting budget.
 *
 * Pure; `lib/event-hub.ts` writes it to the database.
 */

import { addDaysToKey, dateKeyInZone, DEFAULT_TIME_ZONE } from "@/lib/datetime";
import { checklistFor, riskTier, soberMonitorsNeeded, type ChecklistItemSpec, type RiskContext, type RiskTier } from "@/lib/risk-model";

export interface BlueprintTask {
  key: string;
  title: string;
  /** Position key (org_positions.key) that owns it. */
  position: string;
  daysBefore: number;
  dueDate: string;
}

export interface BlueprintForm {
  key: string;
  title: string;
  type: "waiver" | "guest_list" | "general";
  description: string;
}

export interface BlueprintBudgetLine {
  category: string;
  type: "income" | "expense";
  budgeted: number;
}

export interface EventBlueprint {
  tier: RiskTier;
  checklist: ChecklistItemSpec[];
  tasks: BlueprintTask[];
  forms: BlueprintForm[];
  budget: BlueprintBudgetLine[];
}

interface TaskDef { key: string; title: string; position: string; daysBefore: number }

const COMMON_TASKS: TaskDef[] = [
  { key: "book_venue", title: "Confirm the venue", position: "social_chair", daysBefore: 21 },
  { key: "announce", title: "Announce the event to the chapter", position: "secretary", daysBefore: 14 },
  { key: "risk_checklist", title: "Finish the risk checklist", position: "risk_manager", daysBefore: 7 },
];

const SOCIAL_TASKS: TaskDef[] = [
  { key: "theme", title: "Pick theme and attire", position: "social_chair", daysBefore: 21 },
  { key: "guest_list", title: "Close the guest list", position: "social_chair", daysBefore: 2 },
];

const ALCOHOL_TASKS: TaskDef[] = [
  { key: "vendor_contract", title: "Sign the licensed vendor contract", position: "risk_manager", daysBefore: 14 },
  { key: "sober_monitors", title: "Name the sober monitors", position: "risk_manager", daysBefore: 5 },
  { key: "safe_rides", title: "Arrange safe rides home", position: "risk_manager", daysBefore: 3 },
];

const OFFSITE_TASKS: TaskDef[] = [
  { key: "venue_contract", title: "Get the venue contract and insurance certificate", position: "treasurer", daysBefore: 14 },
  { key: "transport", title: "Book transportation to the venue", position: "social_chair", daysBefore: 10 },
];

const LARGE_TASKS: TaskDef[] = [
  { key: "security", title: "Book security / door team", position: "risk_manager", daysBefore: 10 },
];

const PHILANTHROPY_TASKS: TaskDef[] = [
  { key: "beneficiary", title: "Confirm the beneficiary", position: "philanthropy_chair", daysBefore: 21 },
  { key: "donations", title: "Set up the donation page", position: "philanthropy_chair", daysBefore: 14 },
];

const TRAVEL_TASKS: TaskDef[] = [
  { key: "itinerary", title: "Share the itinerary with the advisor", position: "president", daysBefore: 7 },
  { key: "drivers", title: "Name and approve drivers", position: "risk_manager", daysBefore: 7 },
];

const SOCIAL_TYPES = new Set(["mixer", "date_party", "formal", "brotherhood", "sisterhood"]);
const PHILANTHROPY_TYPES = new Set(["philanthropy", "fundraiser", "service", "volunteer"]);
const TRAVEL_TYPES = new Set(["retreat", "travel", "tournament"]);

export function buildEventBlueprint(
  ctx: RiskContext,
  startsAt: string,
  opts: { timeZone?: string; todayKey?: string } = {},
): EventBlueprint {
  const timeZone = opts.timeZone ?? DEFAULT_TIME_ZONE;
  const eventDay = dateKeyInZone(startsAt, timeZone);
  const today = opts.todayKey ?? dateKeyInZone(new Date(), timeZone);

  const defs: TaskDef[] = [...COMMON_TASKS];
  if (SOCIAL_TYPES.has(ctx.eventType)) defs.push(...SOCIAL_TASKS);
  if (ctx.alcohol) defs.push(...ALCOHOL_TASKS);
  if (ctx.offCampus) defs.push(...OFFSITE_TASKS);
  if (ctx.expectedAttendance > 100) defs.push(...LARGE_TASKS);
  if (PHILANTHROPY_TYPES.has(ctx.eventType)) defs.push(...PHILANTHROPY_TASKS);
  if (TRAVEL_TYPES.has(ctx.eventType)) defs.push(...TRAVEL_TASKS);

  const seen = new Set<string>();
  const tasks: BlueprintTask[] = [];
  for (const d of defs) {
    if (seen.has(d.key)) continue;
    seen.add(d.key);
    // Never due before today; an event planned late gets everything due now.
    const due = addDaysToKey(eventDay, -d.daysBefore);
    tasks.push({ ...d, dueDate: due < today ? today : due });
  }
  tasks.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.key.localeCompare(b.key)));

  const forms: BlueprintForm[] = [];
  if (ctx.alcohol || ctx.offCampus || TRAVEL_TYPES.has(ctx.eventType)) {
    forms.push({
      key: "event_waiver",
      title: "Event waiver",
      type: "waiver",
      description: "Every attendee signs before the event.",
    });
  }
  if (ctx.alcohol || SOCIAL_TYPES.has(ctx.eventType)) {
    forms.push({
      key: "guest_list",
      title: "Guest list",
      type: "guest_list",
      description: "Members list their guests. The list closes two days before the event.",
    });
  }

  const n = Math.max(0, ctx.expectedAttendance);
  const budget: BlueprintBudgetLine[] = [
    { category: "Venue", type: "expense", budgeted: ctx.offCampus ? 500 : 0 },
    { category: "Food & water", type: "expense", budgeted: Math.round(n * 6) },
    { category: "Decorations", type: "expense", budgeted: SOCIAL_TYPES.has(ctx.eventType) ? 150 : 50 },
  ];
  if (ctx.alcohol) {
    budget.push({ category: "Licensed vendor / bartending", type: "expense", budgeted: Math.round(250 + n * 2) });
    budget.push({ category: "Sober monitor supplies", type: "expense", budgeted: soberMonitorsNeeded(ctx) * 10 });
  }
  if (ctx.offCampus) budget.push({ category: "Transportation", type: "expense", budgeted: Math.round(n * 8) });
  if (n > 100) budget.push({ category: "Security", type: "expense", budgeted: 400 });
  if (PHILANTHROPY_TYPES.has(ctx.eventType)) budget.push({ category: "Donations raised", type: "income", budgeted: 0 });

  return { tier: riskTier(ctx), checklist: checklistFor(ctx), tasks, forms, budget };
}
