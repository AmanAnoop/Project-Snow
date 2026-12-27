export type RoleName =
  | "owner"
  | "president"
  | "vice_president"
  | "treasurer"
  | "secretary"
  | "social_chair"
  | "recruitment_chair"
  | "risk_manager"
  | "philanthropy_chair"
  | "alumni_chair"
  | "nme_chair"
  | "standards_chair"
  | "pr_chair"
  | "advisor"
  | "general_member"
  | "alumni"
  | "parent"
  | "university_admin"
  // SportsOS
  | "captain"
  | "co_captain"
  | "coach"
  | "travel_coordinator"
  | "equipment_manager"
  | "safety_officer"
  | "tryout_coordinator"
  | "player"
  | "campus_rec_admin";

export const PERMISSION_KEYS = [
  "view_roster",
  "edit_roster",
  "view_payments",
  "manage_payments",
  "view_recruitment",
  "manage_recruitment",
  "send_mass_texts",
  "manage_events",
  "manage_guest_lists",
  "view_incidents",
  "manage_incidents",
  "view_photos",
  "approve_photos",
  "view_standards",
  "manage_standards",
  "view_documents",
  "manage_documents",
  "view_reports",
  "manage_org_settings",
  "manage_budget",
  "manage_housing",
  "manage_nme",
  "view_injuries",
  "manage_injuries",
  "manage_waivers",
  "manage_tryouts",
  "manage_travel",
  "manage_equipment",
  "manage_vendors",
  "manage_alumni",
  "admin",
  "manage_philanthropy",
  "manage_social",
  "manage_governance",
  "manage_study_hours",
  "manage_points",
  "manage_forms",
  "manage_tasks",
  "manage_club",
  "send_announcements",
  "scan_tickets",
  "manage_interchapter",
  "view_team_dues",
  "edit_recruits",
  "edit_recruit_connections",
  "edit_recruit_matches",
  "keep_chapter_lists",
  "keep_event_records",
  "keep_point_records",
  "keep_member_records",
  "manage_rides",
  "handle_repairs",
  "review_dues_help",
  "record_gifts",
  "keep_chapter_records",
  "post_to_feed",
  "record_waivers",
  "change_invite_code",
  "change_reimbursement_limit",
  "edit_interests",
] as const;

export type Permission = (typeof PERMISSION_KEYS)[number];

export const PERMISSION_LABELS: Record<Permission, string> = {
  view_roster: "View the roster",
  edit_roster: "Edit the roster",
  view_payments: "View chapter payments",
  manage_payments: "Manage chapter payments",
  view_recruitment: "View recruitment records",
  manage_recruitment: "Manage recruitment",
  send_mass_texts: "Send group texts",
  manage_events: "Manage events",
  manage_guest_lists: "Manage guest lists",
  view_incidents: "View incident reports",
  manage_incidents: "Manage incident reports",
  view_photos: "View photos",
  approve_photos: "Approve photos",
  view_standards: "View standards cases",
  manage_standards: "Manage standards cases",
  view_documents: "View documents",
  manage_documents: "Manage documents",
  view_reports: "View reports",
  manage_org_settings: "Edit chapter settings",
  manage_budget: "Manage the budget",
  manage_housing: "Manage rooms and housing",
  manage_nme: "Manage new member education",
  view_injuries: "View injury reports",
  manage_injuries: "Manage injury reports",
  manage_waivers: "Manage waivers",
  manage_tryouts: "Manage tryouts",
  manage_travel: "Manage travel",
  manage_equipment: "Manage equipment",
  manage_vendors: "Manage vendors",
  manage_alumni: "Manage alumni activities",
  admin: "Use organization administration",
  manage_philanthropy: "Manage philanthropy campaigns",
  manage_social: "Manage the social calendar",
  manage_governance: "Manage meetings and votes",
  manage_study_hours: "Manage study hours",
  manage_points: "Manage points",
  manage_forms: "Manage forms",
  manage_tasks: "Manage chapter tasks",
  manage_club: "Manage club settings",
  send_announcements: "Send announcements",
  scan_tickets: "Scan event tickets",
  manage_interchapter: "Manage interchapter activities",
  view_team_dues: "View team dues",
  edit_recruits: "Open and update recruit records",
  edit_recruit_connections: "Record who knows a recruit",
  edit_recruit_matches: "Update suggested recruit matches",
  keep_chapter_lists: "Keep vendors, places, templates and social posts",
  keep_event_records: "Keep event, RSVP and risk records",
  keep_point_records: "Keep points and point rules",
  keep_member_records: "Open private documents, photos, form answers and the roster",
  manage_rides: "Run Safe Rides for an event",
  handle_repairs: "Handle repair requests",
  review_dues_help: "See and decide requests for help with dues",
  record_gifts: "Record cash and check gifts",
  keep_chapter_records: "Keep alumni, new member, club, housing, waiver and reimbursement records",
  post_to_feed: "Post photos to the chapter feed",
  record_waivers: "Record paper waivers for players",
  change_invite_code: "Change the invite code",
  change_reimbursement_limit: "Change the reimbursement limit",
  edit_interests: "Edit the interests of other members",
};

export const NON_DELEGABLE_PERMISSIONS: readonly Permission[] = ["admin", "manage_budget", "manage_payments", "view_payments", "view_team_dues",
  // What officer roles can already do with recruits (migration 299). Seats use view_recruitment or manage_recruitment.
  "edit_recruits", "edit_recruit_connections", "edit_recruit_matches",
  // And with chapter lists and event records (migration 307).
  "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records",
  // Repairs, help with dues and offline gifts (migration 360). A seat handles repairs with manage_housing.
  "handle_repairs", "review_dues_help", "record_gifts",
  // The last tables that asked for any officer (migration 371).
  "keep_chapter_records",
  // Short role lists the routes kept (migration 372).
  "post_to_feed", "record_waivers", "change_invite_code", "change_reimbursement_limit", "edit_interests"];

const ROLE_PERMISSIONS: Record<RoleName, readonly Permission[]> = {
  owner: PERMISSION_KEYS,
  president: PERMISSION_KEYS,
  vice_president: ["view_roster", "edit_roster", "view_payments", "manage_payments", "manage_events", "manage_guest_lists", "view_incidents", "manage_incidents", "view_photos", "approve_photos", "view_standards", "manage_standards", "view_documents", "manage_documents", "view_reports", "manage_org_settings", "manage_budget", "manage_housing", "manage_nme", "manage_tryouts", "manage_vendors", "manage_alumni", "manage_philanthropy", "manage_social", "manage_governance", "manage_study_hours", "manage_points", "manage_forms", "manage_tasks", "manage_club", "send_announcements", "scan_tickets", "manage_interchapter", "edit_recruits", "edit_recruit_connections", "edit_recruit_matches", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "manage_rides", "handle_repairs", "record_gifts", "keep_chapter_records", "post_to_feed", "record_waivers", "edit_interests"],
  treasurer: ["view_roster", "view_payments", "manage_payments", "view_documents", "manage_documents", "view_reports", "manage_budget", "manage_housing", "manage_philanthropy", "manage_social", "manage_forms", "manage_tasks", "manage_interchapter", "view_team_dues", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "review_dues_help", "record_gifts", "keep_chapter_records", "post_to_feed", "record_waivers"],
  secretary: ["view_roster", "edit_roster", "manage_events", "view_documents", "manage_documents", "view_reports", "manage_tryouts", "manage_philanthropy", "manage_social", "manage_governance", "manage_study_hours", "manage_points", "manage_forms", "manage_tasks", "send_announcements", "scan_tickets", "manage_interchapter", "edit_recruits", "edit_recruit_connections", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed", "record_waivers", "edit_interests"],
  social_chair: ["view_roster", "manage_events", "manage_guest_lists", "view_photos", "approve_photos", "view_documents", "view_reports", "manage_philanthropy", "manage_social", "manage_points", "manage_tasks", "send_announcements", "scan_tickets", "manage_interchapter", "edit_recruits", "edit_recruit_connections", "edit_recruit_matches", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "manage_rides", "handle_repairs", "keep_chapter_records", "post_to_feed"],
  recruitment_chair: ["view_roster", "view_recruitment", "manage_recruitment", "send_mass_texts", "manage_events", "view_photos", "view_reports", "manage_philanthropy", "manage_social", "manage_points", "manage_tasks", "send_announcements", "scan_tickets", "manage_interchapter", "edit_recruits", "edit_recruit_connections", "edit_recruit_matches", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed", "edit_interests"],
  risk_manager: ["view_roster", "manage_events", "manage_guest_lists", "view_incidents", "manage_incidents", "view_documents", "manage_documents", "view_reports", "manage_philanthropy", "manage_social", "manage_points", "manage_forms", "manage_tasks", "send_announcements", "scan_tickets", "manage_interchapter", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "manage_rides", "handle_repairs", "keep_chapter_records", "post_to_feed", "record_waivers"],
  philanthropy_chair: ["view_roster", "manage_events", "view_photos", "view_documents", "manage_documents", "view_reports", "manage_alumni", "manage_philanthropy", "manage_social", "manage_points", "manage_forms", "manage_tasks", "send_announcements", "scan_tickets", "manage_interchapter", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "record_gifts", "keep_chapter_records", "post_to_feed"],
  alumni_chair: ["view_roster", "view_documents", "view_reports", "manage_alumni", "manage_philanthropy", "manage_social", "manage_tasks", "manage_interchapter", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed"],
  nme_chair: ["view_roster", "manage_events", "view_documents", "manage_documents", "view_reports", "manage_nme", "manage_philanthropy", "manage_social", "manage_points", "manage_forms", "manage_tasks", "send_announcements", "scan_tickets", "manage_interchapter", "edit_recruits", "edit_recruit_connections", "edit_recruit_matches", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed"],
  standards_chair: ["view_roster", "view_incidents", "manage_incidents", "view_standards", "manage_standards", "view_reports", "manage_philanthropy", "manage_social", "manage_tasks", "manage_interchapter", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed"],
  pr_chair: ["view_roster", "manage_events", "view_photos", "approve_photos", "view_documents", "view_reports", "manage_philanthropy", "manage_social", "manage_points", "manage_tasks", "send_announcements", "scan_tickets", "manage_interchapter", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed"],
  advisor: ["view_roster", "view_payments", "view_incidents", "manage_incidents", "view_standards", "manage_standards", "view_documents", "view_reports", "manage_org_settings", "view_injuries", "manage_philanthropy", "manage_social", "manage_tasks", "manage_interchapter", "view_team_dues", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed", "change_invite_code"],
  general_member: ["view_roster", "view_photos", "view_documents"],
  alumni: ["view_roster", "view_photos"],
  parent: [],
  university_admin: ["view_roster", "view_incidents", "view_standards", "view_reports"],
  captain: ["view_roster", "edit_roster", "manage_events", "manage_guest_lists", "view_photos", "approve_photos", "view_documents", "manage_documents", "view_reports", "view_injuries", "manage_injuries", "manage_waivers", "manage_tryouts", "manage_travel", "manage_equipment", "manage_philanthropy", "manage_social", "manage_study_hours", "manage_points", "manage_forms", "manage_tasks", "send_announcements", "scan_tickets", "manage_interchapter", "view_team_dues", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "manage_rides", "handle_repairs", "keep_chapter_records", "post_to_feed", "record_waivers"],
  co_captain: ["view_roster", "edit_roster", "manage_events", "view_photos", "view_documents", "view_reports", "view_injuries", "manage_tryouts", "manage_travel", "manage_philanthropy", "manage_social", "manage_study_hours", "manage_points", "manage_tasks", "send_announcements", "scan_tickets", "manage_interchapter", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed"],
  coach: ["view_roster", "edit_roster", "manage_events", "view_reports", "view_injuries", "manage_injuries", "manage_tryouts", "manage_philanthropy", "manage_social", "manage_study_hours", "manage_points", "manage_tasks", "send_announcements", "scan_tickets", "manage_interchapter", "view_team_dues", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed", "record_waivers"],
  travel_coordinator: ["view_roster", "view_reports", "manage_waivers", "manage_travel", "manage_philanthropy", "manage_social", "manage_tasks", "manage_interchapter", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed"],
  equipment_manager: ["view_roster", "view_reports", "manage_equipment", "manage_philanthropy", "manage_social", "manage_tasks", "manage_interchapter", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "handle_repairs", "keep_chapter_records", "post_to_feed"],
  safety_officer: ["view_roster", "view_incidents", "manage_incidents", "view_reports", "view_injuries", "manage_injuries", "manage_waivers", "manage_philanthropy", "manage_social", "manage_tasks", "manage_interchapter", "edit_recruits", "keep_chapter_lists", "keep_event_records", "keep_point_records", "keep_member_records", "manage_rides", "handle_repairs", "keep_chapter_records", "post_to_feed"],
  tryout_coordinator: ["view_roster", "view_reports", "manage_tryouts", "post_to_feed"],
  player: ["view_roster", "view_photos", "view_documents"],
  campus_rec_admin: ["view_roster", "view_incidents", "view_reports", "manage_waivers"],
};

export function can(role: RoleName, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function getRolePermissions(role: RoleName): Permission[] {
  return [...(ROLE_PERMISSIONS[role] ?? [])];
}

export const GREEK_ROLES: RoleName[] = [
  "owner","president","vice_president","treasurer","secretary",
  "social_chair","recruitment_chair","risk_manager","philanthropy_chair",
  "alumni_chair","nme_chair","standards_chair","pr_chair",
  "advisor","general_member","alumni","parent","university_admin",
];

export const SPORTS_ROLES: RoleName[] = [
  "captain","co_captain","coach","treasurer","travel_coordinator",
  "equipment_manager","safety_officer","tryout_coordinator","player",
  "alumni","parent","campus_rec_admin",
];

export const ROLE_LABELS: Record<RoleName, string> = {
  owner: "Owner/Admin",
  president: "President",
  vice_president: "Vice President",
  treasurer: "Treasurer",
  secretary: "Secretary",
  social_chair: "Social Chair",
  recruitment_chair: "Recruitment Chair",
  risk_manager: "Risk Manager",
  philanthropy_chair: "Philanthropy Chair",
  alumni_chair: "Alumni Chair",
  nme_chair: "New Member Educator",
  standards_chair: "Standards Chair",
  pr_chair: "PR/Social Media Chair",
  advisor: "Advisor",
  general_member: "General Member",
  alumni: "Alumni/Alumnae",
  parent: "Parent/Guardian",
  university_admin: "University Admin",
  captain: "Captain",
  co_captain: "Co-Captain",
  coach: "Coach",
  travel_coordinator: "Travel Coordinator",
  equipment_manager: "Equipment Manager",
  safety_officer: "Safety Officer",
  tryout_coordinator: "Tryout Coordinator",
  player: "Player",
  campus_rec_admin: "Campus Recreation Admin",
};
