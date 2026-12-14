# Changelog

Changes on branch `claude/fervent-ride-59zeq7`, grouped by page. Database changes are in
`supabase/migrations/074…` and must be applied before deploying (see PLAN.md → Rollout).

## Phase 0 — bugs from the live audit

### Everywhere
- **Realtime:** no more crash from reused channels. Each subscription gets its own channel and
  is removed when the page closes (`lib/realtime.ts`).
- **Time zones:** dates and times show in the chapter's time zone (`organizations.timezone`,
  default America/Chicago), not the browser's or the server's. Date-only values (due dates,
  campaign end dates) are never shifted a day. One helper: `lib/datetime.ts`.
- **AI features:** a failure now shows a message saying what went wrong (not set up, busy,
  refused, timed out) instead of doing nothing. Default model updated.
- **Terminology:** labels follow the org type (`lib/terminology.ts`). A fraternity no longer sees
  "Sisterhood", a sorority no longer sees "Brotherhood", and non-Greek orgs see neutral words.
- **404:** a branded "We couldn't find that page" page with a link back to the dashboard.
- **Phone drawer:** if the window grows to desktop width while the drawer is open, it closes,
  so its backdrop no longer stays over the page.

### Home (Dashboard)
- Dues owed, outstanding and overdue figures come from the shared dues ledger, so they match
  Payments, Admin and Health.
- The health score is the same number Health shows.
- "Budget used" says "No budget set" when there is no budget.

### Payments / Dues
- One ledger rule for everyone (`lib/finance-ledger.ts`, SQL views `payment_balances` and
  `member_balances`, RPC `org_finance_summary`). Waived, refunded and cancelled charges count for
  nothing. Paying more than a charge leaves a credit that pays the member's oldest open charge.
  Collected can't pass 100%.
- New "Members overdue" card with the overdue amount and number of charges. Unused credit is shown.
- The member dues table shows each member's credit.
- **Hardship requests** no longer create a task. Tasks are visible to the whole chapter; the
  request is now seen only by the requester, the treasurer, the president and owners, who get a
  private notification. Existing hardship tasks are cancelled and their personal details removed
  (migration 075).

### Admin
- Member, dues and reimbursement counts come from the shared metrics, so they match Home.
- Event status (upcoming, live, past, cancelled) is worked out from the dates, not a stale field.
- Integration status shows whether AI and SMS are really set up instead of "check env".

### Health
- "Needs work" is the number of metrics under 60, with their names, so it agrees with the score.
- Member counts leave out removed members and pending invites; archived budgets are ignored.

### Settings
- The Members tab counts the chapter's members correctly (it showed 0).

### New Member Education
- Progress counts required modules only, everywhere. Module order starts at 1.

### Events
- Calendar "today" and every date use the chapter's time zone.
- Create Event: the title placeholder uses the current year; the category placeholder uses the
  org's own word for bonding events.

### Philanthropy
- Campaign status (scheduled, active, ended) is worked out from the dates.
- The public donate page says when a campaign has ended or hasn't started and hides the form.
  (Card checkout on the server is unchanged; see PLAN.md, it touches payments.)

### Risk Management
- A checklist can't be approved until its required items are done: guest ratio, security plan,
  emergency plan, food and water, and for alcohol events the alcohol policy, a transportation plan
  and at least one named sober monitor. The page lists what's missing and disables Approve.
- The same rule is enforced on the server and in the database (trigger, migration 075), so it
  can't be bypassed. Approving a checklist marks its event risk-approved; an event can't be marked
  approved without an approved checklist.

### Big/Little
- The match counts and the pairs table use the same list, so "1 active match" no longer appears
  over an empty table. The suggestion button is labelled "Suggest matches" (it is local scoring).

### Tasks
- Board columns scroll on small screens and long titles wrap instead of being cut off. Tasks can
  be moved with the keyboard.
- Hardship tasks no longer show a "Request from" name.

### Points / Study hours
- Leaderboards give tied members the same rank (1, 2, 2, 4).

### Documents
- Folder chips have readable contrast; the selected chip is marked for screen readers.

### Profile & Account
- One page: `/profile` now has Profile, Privacy, Sign-in, Notifications and Organizations tabs.
  `/account` redirects there.
- Full name and preferred name have one source (the account profile). Saving copies them to
  every chapter roster row (and migration 075 keeps them in sync in the database).

### Travel / Forms
- The travel planner's example chips set the attendee count from the example text.
- AI failures in the travel planner and form scan show a clear message.

### Reimbursements / Budget
- "Budget remaining" and "Budget used" say "No budget set" instead of showing $0 when there is
  no budget.

## Phase 1 — database security and speed (applied to production)

- Migrations 074–077 dry-run against the live database, then applied. Functions have a fixed
  search path; trigger and server-only functions can't be called from the API; access rules call
  `auth.uid()` once per query instead of once per row; every foreign key has an index;
  service-only tables have an explicit "no API access" rule. Details and the justified exceptions
  are in PLAN.md.

## Phase 2 — shared foundations

### Home
- **My to-dos:** one list drawn from every module — dues owed (overdue first), tasks assigned to
  you (directly or with others), required forms, RSVPs for events in the next two weeks, required
  NME modules for new members, and study hours when the chapter sets a weekly goal
  (`settings.study_hours_weekly_goal`). Members see it in place of the old "To do"; officers see
  it under "Needs attention". Built in `lib/todos.ts` (unit-tested).

### Events
- Officers see an **Event history** timeline on the event page (risk approvals and more).

### Risk, Tasks, Reimbursements
- Approvals, status changes and payments are recorded in the activity log (`lib/activity.ts`),
  which feeds record timelines. Nothing private is written there.

### Positions (database, migration 078)
- Officer seats (`org_positions`) and who holds them (`org_position_holders`), backfilled from
  current roles, so work can be assigned to "the Treasurer" and follow whoever holds it.

### Accessibility
- Every icon-only button now has a spoken name (back, delete, remove, like/pass, mark as read,
  move up/down…). The task card's edit button also shows on keyboard focus.

### Saving (everywhere)
- When a save fails, the message now says why — the server's own reason (for example "Can't
  approve yet. Still needed: …") instead of a generic "Failed to …". 33 places across payments,
  settings, travel, comms, recruitment, coaches, equipment and more (`lib/client/mutate.ts`;
  new code uses `mutate()`, which also toasts success and catches network errors).

### Events calendar
- Keyboard: one tab stop for the month; arrow keys move between days (crossing into the next or
  previous month), Home/End jump to the start/end of the week, Page Up/Page Down change month.

## Phase 3 & 4 — events as the hub, template-driven risk (migration 079, applied)

### Create Event
- New fields: **Expected guests** and **Off campus**. As you fill in the form it tells you the
  risk tier and which checklist sections the event will get.
- Creating an event now sets up its plan automatically: a risk checklist built from templates,
  tasks with due dates counted back from the event (each owned by a position — Risk Chair,
  Social Chair, Treasurer… — and assigned to whoever holds it), the forms attendees sign (waiver,
  guest list) and a starting budget. A "Mixer, alcohol, 120 guests, off campus" gets the Every
  event, Alcohol, Off campus, More than 100 guests and Social sections (17 items, 5 sober
  monitors), 11 tasks, a waiver and a guest list, and a budget with vendor, transport and security
  lines.

### Event page
- New **event plan** with tabs: Risk, Tasks, Forms, Budget & reimbursements, and Trip (when one
  is linked). Older events get a "Set up event plan" button.
- **Risk tab:** each item shows what proof it needs — upload a file (stored privately), write the
  details, or name the people (e.g. sober monitors from the roster). The page lists what is still
  missing. Approval buttons appear for the roles the tier needs: low risk → Risk Chair; high risk
  → President, plus Advisor when the chapter has one. Approvals can be withdrawn.
- **Cannot be approved without proof** — enforced by the database: an approval is refused while
  any required item lacks its proof, only someone holding the role can give it, the last approval
  marks the checklist and the event approved, and un-checking an item or withdrawing an approval
  reopens both.

### Home → My to-dos
- Members going to an event see "Sign: Event waiver — …" until they sign, due the day before.

### Risk Management
- Checklists that belong to an event link to the event's checklist and approvals. Existing
  checklists were copied into the new item model with the same items; approved ones stay approved.

### Data links (migration 079)
- Events: expected attendance, off campus. Tasks: owning position, blueprint key. Forms and trips
  can belong to an event. Reimbursements can point at a budget line.

### Budget & reimbursements (follow-up)
- **Fixed before it could bite:** several screens and the automatic budget sync used "the most
  recently created budget" as the chapter budget. With every event now getting its own budget,
  chapter dues would have been synced into the newest event's budget. They now ignore event
  budgets (Home, Finance, Health, Reimbursements, auto-sync, semester setup).
- An event's budget, when synced, only counts that event's reimbursements and never the
  chapter's dues or donations.
- Reimbursement form: after picking an event you can pick the event's budget line. When the
  reimbursement is paid, it counts on that line (once) and the event's budget refreshes.

### Standards (migration 080, applied)
- **Obligations:** a case can now carry obligations — fine, service hours, education, probation
  or other — each with a due date. Standards officers mark them done or waived; the member can
  never mark their own.
- **Fines are real charges:** adding a fine puts a "Standards fine" charge on the member's dues
  (no case details on it). Paying it completes the obligation automatically.
- **Cases close themselves:** when the last open obligation of a resolved case is done or waived,
  the case closes.
- **Members** see their open obligations in My to-dos and on a new "My obligations" page
  (`/standards/mine`), which shows only their own — never the case file.
- **Incidents → cases:** Risk Management has "Refer to standards" on open incidents; it opens a
  standards case linked to the incident and marks the incident referred.
- **Fixed:** scheduling a hearing never saved the hearing date (the API ignored it), and the time
  was read as UTC. Both fixed.

## Events can't go ahead unsanctioned (migration 083, applied)
- An event that needs sanction — alcohol, off campus, more than 100 guests, a retreat or trip, or
  marked high risk — is created as a **draft held for approval**: members can't see it or RSVP.
  Approving its risk checklist (the President, for high risk) publishes it automatically. If
  approval is lost later (an item un-checked, an approval withdrawn, the risk raised), it goes back
  to a held draft. Low-risk events (a chapter meeting) publish as before.
- The event page says when an event is being held, and Create Event tells you on save.
- **Editing an event** now includes Expected guests, Alcohol and Off campus. Changing them adds
  the missing risk sections and tasks and updates the risk level (re-opening approval if needed).
- **Payment plans are private:** only finance officers and the member whose charge it is can see a
  plan; only finance officers can change one (every member could read them before).

## Risk Management
- "Event checklist" replaces the old Risk assessment wizard and Quick checklist: pick an event,
  its checklist is built from what it involves, and its Risk tab opens. Old checklists without an
  event can be attached to one and approved there.

## Event page — Day of and Debrief (migration 081, applied)
- **Day of** tab (from 6 hours before to 6 hours after the event): who's on duty (sober monitors,
  security, drivers), the written plans (emergency, transport), a link to check-in, and
  **Report an incident**, which goes straight to the risk officers.
- **Debrief** tab for officers once the event has started: actual attendance, what went well,
  what to change, and — if something happened — file an incident report linked to the event in
  the same step.

## Policy clean-up (migration 084, applied)
- Database access rules that overlapped (a "do everything" rule plus specific ones on the same
  table) were split per action and combined: 63 overlaps → 0. Who can see or change what is
  unchanged; each query checks one rule instead of several.

## Tasks & officer positions (migration 085, applied)
- **Settings → Positions:** every position and who holds it. Positions named after a role follow
  the Members tab automatically. Admins can add positions (e.g. "House Manager"), rename them, and
  assign or end the holder of custom positions.
- **Positions follow roles:** changing a member's role or removing them updates who holds each
  position, so event tasks and position tasks reach the right person.
- **Tasks:** new "Assign to position" option. The task goes to whoever holds the position and
  moves to the next person when it changes hands (they're notified). Cards and the list show the
  position, or "(vacant)".
- **Overdue nudges (daily):** the assignee on days 1, 3 and 7 then weekly; from day 3 the
  president (or owner) too. In-app and push only, no SMS. "Overdue" uses the chapter's time zone.

## Travel, Forms, Study hours (migration 088, applied)
### Travel
- "Trip from event" (Travel list, and "Create trip" on an event's plan): copies the event's name,
  dates and place, and adds members going to the event as attending.
- Trip page: linked **Event** card; **Waiver** card — pick the form members must sign, see who
  hasn't. Members going but not signed can't be confirmed (enforced in the database).
- New **Cars** tab: drivers with seats, riders per car, "Fill open seats", a "Without a seat" list,
  and warnings for full cars or people driving/riding who aren't going.
### Forms
- Officers see "x signed, y still to sign" on required and event forms; **Who signed** lists both
  groups with a **Remind** button (in-app notifications). Due dates in the chapter's time zone;
  overdue forms are flagged. Officer-only CSV export, safe against spreadsheet formulas.
### Study hours
- Officers set the chapter's **weekly goal** and **personal goals** (e.g. academic probation,
  visible only to officers and that member). Weekly progress per member (logged vs goal, verified
  vs not). Officers verify others' sessions, never their own (enforced in the database).
### Home → My to-dos
- Members going on a trip see "Sign: Trip waiver — …" until they sign; study-hours reminders use
  the member's personal goal when they have one.

## Recruitment (migration 086)
- One stage per PNM: Lead → Met → Invited → Bid voted → Bid extended → Accepted / Declined /
  Dropped, on a Pipeline board with counts; moves are recorded on the PNM's timeline.
- Numbers row: leads, met, bids out, accepted, acceptance rate. Cards show events attended;
  inviting a PNM moves a lead to Invited, checking them in moves a lead to Met.
- **Bid votes:** the recruitment chair, president or owner opens a vote (all active members or
  officers only, default two-thirds threshold). Each member votes once and privately; only the
  chair, president and owner see counts. "Close & count" moves a passing PNM to Bid voted.
- Privacy: evaluation notes, relationships, rush matches and event invites are no longer readable
  by general members.

## Reimbursements & Housing (migration 087)
### Reimbursements
- Up to the chapter threshold (default $250, set by the owner or president) treasurer approval is
  enough; above it the president or owner must also approve — a different person. Only then can
  it be paid. A receipt is required to approve. Nobody can approve or pay their own request. All
  enforced in the database.
- Each row shows who approved and what's still needed; the budget line can be changed until paid.
### Housing
- "Generate rent" creates a semester's rent charges into Payments (preview first; never
  duplicates). Occupancy view with vacancies and move-in/out dates. Members file maintenance
  requests for their room; officers move them Open → In progress → Done with a note.

## Follow-ups after Phase 4

### Event page
- **Tabs:** Overview (details, polls, announcements, comments, tickets, history), Plan (the
  event hub: risk, tasks, forms, budget, trip, day of, debrief), RSVPs (who is coming, with the
  count on the tab) and Photos. The open tab is kept in `?tab=` so links can open RSVPs or
  Photos directly (`components/events/event-page-tabs.tsx`).

### Home — My to-dos
- **Reimbursements to approve:** officers who can give an approval right now (same rule as the
  approval buttons, `stepsAvailableTo`) see one item with the count, total and how long the
  oldest has waited. It turns "soon" after 3 days and "overdue" after 7.
- **Reimbursements sent back:** a member whose request needs more information sees it.
- **Maintenance:** officers who handle maintenance see the number of open requests, marked
  "soon" when any is urgent.

### Notifications
- **Maintenance requests** is a setting of its own (on by default) and has its own icon.

### Standards
- Members who open Standards are taken to their own obligations (`/standards/mine`); the case
  list is for officers.

### Accessibility
- Address, hometown and searchable pickers mark the chosen option for screen readers. Lint is
  now clean (no warnings).

### Tests
- `supabase/tests/database/11_sanction_and_phase4.test.sql`: the mixer (alcohol, off campus, 120
  guests) is held as a hidden draft, can't be published or marked approved without an approved
  checklist, and takes no member RSVPs; a low-risk event publishes; bid ballots are private and
  only the chair sees the count; maintenance requests are visible to the requester and officers.

### Database (migration 089, applied)
- Removed 12 duplicate indexes (each foreign key keeps one index) and merged the two
  reimbursement update rules into one with the same meaning. Supabase's performance advisor now
  shows no warnings. Migration 086 (recruitment) is applied to production.
