export type EligibilityIssue =
  | "unavailable"
  | "inactive"
  | "dues_overdue"
  | "waivers_incomplete"
  | "low_attendance"
  | "low_points"
  | "travel_waiver_missing";

export interface MemberEligibilityInput {
  membershipStatus: string;
  paymentStatus: string;
  attendanceRate: number;
  /** Can't play right now. Never says why. */
  isUnavailable?: boolean;
  completedWaiverTypes?: string[];
  requiredWaiverTypes?: string[];
  pointsTotal?: number;
  pointsMin?: number;
}

const DEFAULT_REQUIRED_WAIVERS: string[] = [
  "liability",
  "emergency_contact",
  "travel_authorization",
];

export function assessMemberEligibility(
  input: MemberEligibilityInput,
  opts?: { minAttendancePercent?: number; requireTravelWaiver?: boolean; requirePoints?: boolean },
): { eligible: boolean; issues: EligibilityIssue[] } {
  const minAttendance = opts?.minAttendancePercent ?? 70;
  const required: string[] = input.requiredWaiverTypes
    ? [...input.requiredWaiverTypes]
    : [...DEFAULT_REQUIRED_WAIVERS];
  const issues: EligibilityIssue[] = [];

  if (input.isUnavailable) issues.push("unavailable");
  if (["inactive", "suspended", "alumni", "removed"].includes(input.membershipStatus)) {
    issues.push("inactive");
  } else if (input.membershipStatus !== "active") {
    // practice squad may still travel at coach discretion — only block clear inactive states above
  }
  if (input.paymentStatus === "overdue") issues.push("dues_overdue");
  if (input.attendanceRate < minAttendance) issues.push("low_attendance");

  const completed = new Set(input.completedWaiverTypes ?? []);
  const missingRequired = required.filter((w) => !completed.has(w));
  if (missingRequired.length > 0) issues.push("waivers_incomplete");
  if (opts?.requireTravelWaiver && !completed.has("travel_authorization")) {
    issues.push("travel_waiver_missing");
  }
  if (opts?.requirePoints && input.pointsMin != null && (input.pointsTotal ?? 0) < input.pointsMin) {
    issues.push("low_points");
  }

  return { eligible: issues.length === 0, issues };
}

/** The team's rule. The roster, travel and lineup screens all go through this. */
export function assessTeamMember(
  m: { membership_status: string; payment_status: string; attendance_rate: number; is_unavailable?: boolean; completedWaiverTypes: string[]; pointsTotal?: number },
  pointsMin?: number,
): { eligible: boolean; issues: EligibilityIssue[] } {
  return assessMemberEligibility(
    {
      membershipStatus: m.membership_status,
      paymentStatus: m.payment_status,
      attendanceRate: Number(m.attendance_rate ?? 0),
      isUnavailable: m.is_unavailable,
      completedWaiverTypes: m.completedWaiverTypes,
      pointsTotal: m.pointsTotal,
      pointsMin,
    },
    { requireTravelWaiver: true, requirePoints: pointsMin != null && pointsMin > 0 },
  );
}

export function eligibilityIssueLabel(issue: EligibilityIssue): string {
  const map: Record<EligibilityIssue, string> = {
    unavailable: "Unavailable",
    inactive: "Not active on roster",
    dues_overdue: "Dues overdue",
    waivers_incomplete: "Waivers incomplete",
    low_attendance: "Below attendance minimum",
    travel_waiver_missing: "Travel waiver missing",
    low_points: "Below attendance points minimum",
  };
  return map[issue];
}
