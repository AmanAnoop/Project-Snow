import { DEFAULT_FEATURE_FLAGS, OPT_IN_MODULES } from "@/lib/platform-feature-flags";

/**
 * Every feature a chapter can have, in plain words, for the platform staff's
 * screen (/platform-admin/chapters/[orgId]).
 *
 * `state`:
 *  - "ready"     its screens are in the app, so staff can turn it on
 *  - "building"  only planned: turning it on would show nothing, or a missing page
 *  - "blocked"   there is something to settle first (`why`), so nobody turns it on here
 *
 * Finished a feature? Set it to "ready" here and fill in what people notice. A
 * test checks that every "ready" switch is really used by a screen.
 */
export interface ChapterFeature {
  key: string;
  name: string;
  /** What members notice. */
  members: string;
  /** What officers notice. */
  officers?: string;
  /** What has to be set up first. Leave it out when nothing has to be. */
  setup?: string;
  state: "ready" | "building" | "blocked";
  why?: string;
}
export interface FeatureGroup { name: string; features: ChapterFeature[] }

const ready = (key: string, name: string, members: string, officers?: string, setup?: string): ChapterFeature => ({ key, name, members, officers, setup, state: "ready" });
const building = (key: string, name: string, members: string): ChapterFeature => ({ key, name, members, state: "building" });
const blocked = (key: string, name: string, members: string, why: string): ChapterFeature => ({ key, name, members, state: "blocked", why });

export const FEATURE_GROUPS: FeatureGroup[] = [
  { name: "Easy events", features: [
    ready("fast_events", "Quick new event", "Guests from outside can answer an invitation by link.", "New event is one screen with the usual answers filled in. Parties ask the safety questions first."),
    building("one_line_events", "Event from one sentence", "Officers type \"mixer Friday at 9\" and get a draft."),
    building("shared_events", "Events with other chapters", "One event page for both chapters."),
    building("event_recap", "Event recap", "Photos and numbers after an event."),
    building("location_checkin", "Check in by location", "Members check in when they are there."),
  ] },
  { name: "Menu and Home", features: [
    ready("short_menu", "Short menu", "Five items or fewer, with the rest under More.", "Eight items or fewer, by what each officer may do, and one Create button."),
    ready("officer_home", "Home that says what needs you", "Home stays the same.", "Home starts with what is waiting: approve, remind, assign or reply right there."),
    ready("action_search", "Search that does things", "Find any page they can open by typing.", "The same, with the things they can do."),
  ] },
  { name: "Housing", features: [
    ready("house_builder", "House builder", "See the house as a drawing, with their own room.", "Draw the floors and rooms, and move people between them.", "The house's rooms in Housing."),
    building("room_draft", "Live room draft", "Pick a room on their turn."),
    building("chore_board", "Chores", "See and finish house chores."),
    building("meals", "Meals", "Say who is eating, and see the menu."),
  ] },
  { name: "Safe Rides", features: [
    ready("safe_rides", "Safe Rides", "Anyone at an event gets a sober ride home by scanning a code, without an account.",
      "Open rides for an event, approve drivers, and watch every car and who is waiting.", "At least one approved driver for the night, and a pickup address."),
  ] },
  { name: "Parties, shifts and safety", features: [
    building("party_door", "Guest list and door", "Bring guests with a pass."),
    building("id_check", "ID check at the door", "Show an ID at the door."),
    building("shifts", "Shift signups", "Claim or swap a shift."),
    building("safety_checkin", "Safety check-in", "Say they are safe with one tap."),
  ] },
  { name: "Members and standing", features: [
    building("absences", "Absences", "Ask to miss an event."),
    building("good_standing", "Good standing", "See what keeps them in good standing."),
    building("points_goals", "Points goals", "See a goal and what gets them there."),
    building("chapter_service", "Service hours", "Log hours with proof."),
    building("academics", "Grades and study plans", "Keep their own study goals."),
    building("study_checkin", "Study check-in", "Check in to study hours."),
    building("family_tree", "Family tree", "See big and little families."),
    building("alumni_help", "Alumni help", "Ask alumni for advice."),
  ] },
  { name: "Officers and work", features: [
    building("boards", "Boards", "Drag and drop boards."),
    building("handoff_details", "Handoff details", "Leave notes for the next officer."),
    building("handoff_binder", "Handoff binder", "Everything the next officer needs in one place."),
    building("seat_preview", "See it as a seat", "Officers check what a seat can see."),
    building("chapter_committees", "Committees", "Join a committee."),
    building("task_builder", "Task plans", "Tasks that come in the right order."),
    building("case_extras", "Standards extras", "More steps for standards cases."),
    building("file_requests", "File requests", "Send a file an officer asks for."),
    building("sheets", "Sheets", "Simple shared tables."),
    building("password_vault", "Shared passwords", "Officers keep chapter logins in one place."),
  ] },
  { name: "Recruitment", features: [
    building("recruitment_closeout", "End of recruitment", "Recruits become members or are cleaned up."),
    building("rush_kiosk", "Sign-in table", "Recruits sign in on a tablet."),
    building("bid_night", "Bid night", "Follow bids live."),
  ] },
  { name: "Messages and extras", features: [
    building("chat_extras", "Chat extras", "Polls, replies and more in chats."),
    building("mailing_lists", "Mailing lists", "Get chapter email the way they choose."),
    building("daily_games", "Daily games", "A small game each day."),
    building("chapter_site", "Chapter website", "A public page for the chapter."),
  ] },
  { name: "Money", features: [
    building("billing_extras", "Billing extras", "Clearer bills and plans."),
    building("dues_forecast", "Dues forecast", "Officers see what is likely to come in."),
    building("fundraising", "Fundraising", "Share a page and follow the total."),
    building("full_books", "The books", "Officers keep the chapter's books."),
    blocked("stripe_payments", "Card payments", "Pay dues by card.", "Card payments stay off until the money setup is approved."),
    blocked("bank_connections", "Bank connections", "Nothing to see for members.", "Connecting a bank account isn't approved yet."),
  ] },
  { name: "Teams", features: [building("sports_practice", "Practice plans", "See the practice plan and who is in.")] },
  { name: "Other parts of TouseOS", features: [
    ready("interchapter", "Other chapters", "Nothing changes for most members.", "Plan and chat with other chapters.", "The other chapter needs it on too."),
    ready("vendors", "Vendors", "Nothing changes.", "Keep a list of vendors with prices and contracts."),
    ready("university_admin", "University view", "Nothing changes.", "University staff who are members here get their overview."),
    ready("social_content_pack", "Photo packs for posts", "Nothing changes.", "Download approved photos with captions, ready to post."),
    blocked("greekmatch", "GreekMatch", "Meet people from other chapters.", "Held back until its safety review is finished."),
    blocked("ai_assistant", "AI assistant", "Ask questions and get drafts.", "AI isn't approved yet."),
    blocked("officer_ai", "AI help for officers", "Officers get drafts to check.", "AI isn't approved yet."),
    blocked("outside_ai", "Connect an outside AI", "Use their own AI tool with TouseOS.", "AI isn't approved yet."),
  ] },
];

/** One phone app for everyone, so it is never chosen for one chapter. */
export const NOT_BY_CHAPTER = ["native_app"];

const BY_KEY = new Map(FEATURE_GROUPS.flatMap((g) => g.features.map((f) => [f.key, f] as const)));
export const chapterFeature = (key: string): ChapterFeature | undefined => BY_KEY.get(key);
export const featureName = (key: string): string => BY_KEY.get(key)?.name ?? (key === "native_app" ? "Phone app" : key);

/** Whether this chapter has chosen it. It shows only while the platform has it on too. */
export function isChosen(key: string, modules: Record<string, unknown>): boolean {
  return OPT_IN_MODULES.includes(key) ? modules[key] === true : modules[key] !== false;
}

/** Why a change is refused, or null. Turning off is always possible. */
export function refusesChange(key: string, on: boolean): string | null {
  if (NOT_BY_CHAPTER.includes(key)) return "The phone app is for the whole platform, not one chapter.";
  if (!(key in DEFAULT_FEATURE_FLAGS)) return `Unknown feature: ${key}`;
  if (!on) return null;
  const feature = BY_KEY.get(key);
  if (feature?.state === "ready") return null;
  return feature?.state === "blocked" ? `${feature.name} can't be turned on yet. ${feature.why}` : `${featureName(key)} isn't built yet, so there is nothing to turn on.`;
}
