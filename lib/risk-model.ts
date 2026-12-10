/**
 * Template-driven risk model. One definition, used by:
 *  - the event blueprint (which sections an event gets),
 *  - the risk tab (what to show and what proof each item needs),
 *  - migration 079, which seeds `risk_templates` / `risk_template_items` from
 *    the same keys (tests/unit/risk-model.test.ts checks they match).
 *
 * The database enforces approval (`risk_checklist_blockers`); this module
 * mirrors it so the page can say what is missing before anyone clicks.
 */

export type RiskTier = "low" | "high";
export type ProofKind = "none" | "file" | "note" | "people";

export interface RiskContext {
  eventType: string;
  alcohol: boolean;
  offCampus: boolean;
  expectedAttendance: number;
}

export interface RiskTemplateItemDef {
  key: string;
  label: string;
  description?: string;
  required: boolean;
  proof: ProofKind;
  /** For proof "people": how many people must be named (function of attendance). */
  minPeople?: (ctx: RiskContext) => number;
}

export interface RiskTemplateDef {
  key: string;
  title: string;
  appliesTo: (ctx: RiskContext) => boolean;
  items: RiskTemplateItemDef[];
}

/** Guests per sober monitor, and the floor. */
export const SOBER_MONITOR_RATIO = 25;
export const SOBER_MONITOR_MIN = 2;
export const LARGE_EVENT_THRESHOLD = 100;

export const soberMonitorsNeeded = (ctx: RiskContext) =>
  Math.max(SOBER_MONITOR_MIN, Math.ceil(Math.max(0, ctx.expectedAttendance) / SOBER_MONITOR_RATIO));

const SOCIAL_TYPES = new Set(["mixer", "date_party", "formal", "brotherhood", "sisterhood"]);
const PHILANTHROPY_TYPES = new Set(["philanthropy", "fundraiser", "service", "volunteer"]);
const TRAVEL_TYPES = new Set(["retreat", "travel", "tournament"]);

export const RISK_TEMPLATES: RiskTemplateDef[] = [
  {
    key: "base",
    title: "Every event",
    appliesTo: () => true,
    items: [
      { key: "emergency_plan", label: "Emergency action plan", description: "Emergency contacts, nearest hospital and evacuation route shared with officers.", required: true, proof: "note" },
      { key: "venue_confirmed", label: "Venue confirmed", required: true, proof: "none" },
      { key: "food_water", label: "Food and water available", required: true, proof: "none" },
    ],
  },
  {
    key: "alcohol",
    title: "Alcohol",
    appliesTo: (c) => c.alcohol,
    items: [
      { key: "third_party_vendor", label: "Licensed third-party vendor contract", description: "Signed contract with a licensed, insured bartending vendor.", required: true, proof: "file" },
      { key: "sober_monitors", label: "Sober monitors named", description: `At least ${SOBER_MONITOR_MIN}, plus one per ${SOBER_MONITOR_RATIO} guests.`, required: true, proof: "people", minPeople: soberMonitorsNeeded },
      { key: "id_check", label: "ID check and wristbands at the door", required: true, proof: "none" },
      { key: "guest_list", label: "Guest list closed before the event", required: true, proof: "file" },
      { key: "transportation", label: "Safe rides home arranged", required: true, proof: "note" },
      { key: "policy_ack", label: "Alcohol policy reviewed with attendees", required: true, proof: "none" },
    ],
  },
  {
    key: "offsite",
    title: "Off campus",
    appliesTo: (c) => c.offCampus,
    items: [
      { key: "venue_contract", label: "Venue contract", required: true, proof: "file" },
      { key: "venue_insurance", label: "Venue certificate of insurance", required: true, proof: "file" },
      { key: "transport_plan", label: "Transportation to and from the venue", required: true, proof: "note" },
    ],
  },
  {
    key: "large",
    title: `More than ${LARGE_EVENT_THRESHOLD} guests`,
    appliesTo: (c) => c.expectedAttendance > LARGE_EVENT_THRESHOLD,
    items: [
      { key: "security_staff", label: "Security staff or door team", required: true, proof: "people", minPeople: (c) => Math.max(2, Math.ceil(c.expectedAttendance / 75)) },
      { key: "capacity_check", label: "Venue capacity checked against guest count", required: true, proof: "none" },
      { key: "campus_notice", label: "Campus or police notified", required: false, proof: "note" },
    ],
  },
  {
    key: "social",
    title: "Social",
    appliesTo: (c) => SOCIAL_TYPES.has(c.eventType),
    items: [
      { key: "guest_ratio", label: "Guest-to-member ratio within policy", required: true, proof: "none" },
      { key: "theme_review", label: "Theme and attire reviewed", description: "No themes that stereotype or demean any group.", required: true, proof: "none" },
    ],
  },
  {
    key: "philanthropy",
    title: "Philanthropy",
    appliesTo: (c) => PHILANTHROPY_TYPES.has(c.eventType),
    items: [
      { key: "beneficiary_confirmed", label: "Beneficiary confirmed in writing", required: true, proof: "note" },
      { key: "cash_handling", label: "Two people handle and count cash", required: true, proof: "people", minPeople: () => 2 },
    ],
  },
  {
    key: "tailgate",
    title: "Tailgate",
    appliesTo: (c) => c.eventType === "tailgate",
    items: [
      { key: "lot_rules", label: "Parking lot rules reviewed", required: true, proof: "none" },
      { key: "grill_safety", label: "Grill and fire safety plan", required: false, proof: "none" },
    ],
  },
  {
    key: "travel",
    title: "Retreat or travel",
    appliesTo: (c) => TRAVEL_TYPES.has(c.eventType),
    items: [
      { key: "travel_waivers", label: "Travel waivers signed", required: true, proof: "file" },
      { key: "drivers_approved", label: "Drivers named and approved", required: true, proof: "people", minPeople: () => 1 },
      { key: "itinerary_shared", label: "Itinerary shared with advisor", required: true, proof: "note" },
    ],
  },
  {
    key: "recruitment",
    title: "Recruitment",
    appliesTo: (c) => c.eventType === "recruitment",
    items: [
      { key: "dry_event", label: "Event is alcohol-free", required: true, proof: "none" },
      { key: "council_rules", label: "Council recruitment rules reviewed", required: true, proof: "none" },
    ],
  },
];

export function riskTier(ctx: RiskContext): RiskTier {
  if (ctx.alcohol || ctx.offCampus || ctx.expectedAttendance > LARGE_EVENT_THRESHOLD) return "high";
  if (TRAVEL_TYPES.has(ctx.eventType)) return "high";
  return "low";
}

/** Approvals a checklist needs. `hasAdvisor`: the chapter has an advisor on the roster. */
export function requiredApprovals(tier: RiskTier, hasAdvisor: boolean): Array<"risk_manager" | "president" | "advisor"> {
  if (tier === "low") return ["risk_manager"];
  return hasAdvisor ? ["president", "advisor"] : ["president"];
}

/** Roles that may give each approval (owners can stand in for the president). */
export const APPROVAL_ROLES: Record<"risk_manager" | "president" | "advisor", string[]> = {
  risk_manager: ["risk_manager", "president", "owner"],
  president: ["president", "owner"],
  advisor: ["advisor"],
};

export interface ChecklistItemSpec {
  section: string;
  sectionTitle: string;
  key: string;
  label: string;
  description?: string;
  required: boolean;
  proof: ProofKind;
  minPeople: number;
}

/** The items an event gets, in section order. */
export function checklistFor(ctx: RiskContext): ChecklistItemSpec[] {
  const out: ChecklistItemSpec[] = [];
  for (const t of RISK_TEMPLATES) {
    if (!t.appliesTo(ctx)) continue;
    for (const i of t.items) {
      out.push({
        section: t.key,
        sectionTitle: t.title,
        key: i.key,
        label: i.label,
        description: i.description,
        required: i.required,
        proof: i.proof,
        minPeople: i.proof === "people" ? (i.minPeople?.(ctx) ?? 1) : 0,
      });
    }
  }
  return out;
}

export interface ChecklistItemState {
  label: string;
  required: boolean;
  proof: ProofKind;
  min_people: number;
  done: boolean;
  proof_url?: string | null;
  proof_note?: string | null;
  people?: string[] | null;
}

/** Why an item doesn't count yet, or null if it does. Same rule as the database. */
export function itemBlocker(i: ChecklistItemState): string | null {
  if (!i.required) return null;
  if (i.proof === "file" && !i.proof_url) return `${i.label} (upload proof)`;
  if (i.proof === "note" && !(i.proof_note ?? "").trim()) return `${i.label} (add details)`;
  if (i.proof === "people" && (i.people?.length ?? 0) < Math.max(1, i.min_people)) {
    return `${i.label} (name ${Math.max(1, i.min_people)})`;
  }
  if (!i.done) return i.label;
  return null;
}

export function checklistBlockers(
  items: ChecklistItemState[],
  approvalsNeeded: string[],
  approvalsGiven: string[],
): string[] {
  const out = items.map(itemBlocker).filter((x): x is string => Boolean(x));
  const labels: Record<string, string> = { risk_manager: "Risk Chair approval", president: "President approval", advisor: "Advisor approval" };
  for (const a of approvalsNeeded) if (!approvalsGiven.includes(a)) out.push(labels[a] ?? `${a} approval`);
  return out;
}
