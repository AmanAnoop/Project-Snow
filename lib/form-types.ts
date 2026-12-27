import { SPORTS_WAIVER_TYPES } from "@/lib/sports-waiver-types";
import { isSportsOrg } from "@/lib/utils";

const GENERAL_TYPES = [
  { value: "waiver", label: "Waiver" },
  { value: "emergency_contact", label: "Emergency contact" },
  { value: "code_of_conduct", label: "Code of conduct" },
  { value: "travel_form", label: "Travel form" },
  { value: "risk_form", label: "Risk form" },
  { value: "recruitment_interest", label: "Recruitment interest" },
  { value: "reimbursement_form", label: "Reimbursement form" },
  { value: "hardship_request", label: "Hardship request" },
  { value: "housing_form", label: "Housing form" },
  { value: "event_approval", label: "Event approval form" },
  { value: "general", label: "General" },
];

/** The kinds of form an officer can make. A team also gets every waiver its players can be asked for, since signing that kind is what completes it. */
export function formTypesFor(orgType: string): Array<{ value: string; label: string }> {
  if (!isSportsOrg(orgType)) return GENERAL_TYPES;
  const waivers = SPORTS_WAIVER_TYPES.map((t) => ({ value: t.key as string, label: t.label as string }));
  return [...waivers, ...GENERAL_TYPES.filter((t) => !waivers.some((w) => w.value === t.value))];
}

/** A team's travel template is the travel authorization its players need before a trip. */
export function templateTypeFor(orgType: string, type: string): string {
  return isSportsOrg(orgType) && type === "travel_form" ? "travel_authorization" : type;
}
