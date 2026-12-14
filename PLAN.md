# TouseOS: fixes, connected modules and interactive workflows — plan

Branch: `claude/fervent-ride-59zeq7`. One commit (or more) per phase. Schema changes only in new
files under `supabase/migrations/` (numbering continues from `073`). Every migration is written
to be **additive** and re-runnable (`if not exists`, `create or replace`), backfills before
anything is replaced, and drops nothing. Columns/tables that become obsolete (for example the
boolean columns on `risk_checklists`) are kept and listed under "Drop later — needs approval".

Migrations were validated against the live project (`giwnjysprfizhspzfakz`) inside a transaction
that is rolled back; **they have not been applied to production**. Apply them in order before
deploying this branch (see "Rollout" at the end).

## Repo map (what exists)

- Routes: `app/(app)/*` (signed-in app), `app/api/*` (route handlers), public pages in `app/p`,
  `app/join`, `app/pay`, `app/f`, `app/donate`.
- Supabase clients: `lib/supabase/{client,server,route-handler,middleware}.ts`.
- Org context: `hooks/use-org.ts`, `lib/active-org-membership*.ts`, roles in `lib/permissions.ts`.
- UI kit: `components/ui/*` (`EmptyState`, `ErrorState`, `StatCard`, `Modal`, …), toasts via
  `react-hot-toast`.
- Metrics today are computed per page: `lib/dashboard-data.ts` (Home), `lib/health-data.ts`
  (Health), `app/(app)/admin/page.tsx`, `app/(app)/payments/page.tsx`, `app/api/finance/dashboard`.
  That is the root cause of every "numbers disagree" bug.
- Realtime: `hooks/use-unread-notifications.ts`, `hooks/use-chat-realtime.ts`,
  `app/(app)/notifications/page.tsx`, `app/(app)/greekmatch/matches/page.tsx`.

## Phase 0 — bugs from the live audit

| Item | Fix | Files |
|---|---|---|
| Realtime crash | Unique channel topic per mount, `.on()` before `.subscribe()`, cancelled flag so StrictMode's double effect never subscribes twice, `removeChannel` on cleanup. Shared `lib/realtime.ts` helper. | `hooks/use-unread-notifications.ts`, `hooks/use-chat-realtime.ts`, notifications page, greekmatch matches page |
| Time zones | `organizations.timezone` (default `America/Chicago`). `lib/datetime.ts`: `orgToday`, `formatInOrgTz`, `isSameOrgDay`. Calendar "today", notification bodies, Admin/Events lists use it. | migration 074, `lib/datetime.ts`, calendar, notifications, admin |
| Dues math | SQL `payment_balances` + `member_balances` views (security invoker, so RLS applies) and `org_finance_summary(org)` RPC. Overpayment = credit applied to the member's oldest open charge. TS mirror `lib/finance-ledger.ts` with unit tests; one-off parity check against prod data. | migration 074, `lib/metrics/*`, Home, Payments, Admin, Health, finance API |
| Counts that disagree | `org_metrics(org)` RPC (members, pending reimbursements = `submitted`+`needs_info`, open tasks, NME required-only). Health score computed once in `loadHealthScoreForOrg` from those inputs; Home uses it. "Needs work" = number of metrics under 60. Settings members tab counts org members correctly. | migration 074, `lib/health-data.ts`, `lib/dashboard-data.ts`, health client, settings |
| Stale statuses | `lib/status.ts`: `eventStatus(event, now)` and `campaignStatus(campaign, now)` derived from dates. Stored `status`/`is_active` only used for explicit `cancelled`/manual close. | admin, events, philanthropy |
| Risk approval | Trigger `risk_checklists_enforce_approval` refuses `approved = true` unless required items are done and sober monitors ≥ 1 for alcohol events; same guard on `events.risk_approved`. Replaced by the template model in Phase 4. | migration 075 |
| Big/Little | "active match" count and the pairs list read the same filter. | big-little page |
| Profile vs Account | Preferred name lives on `profiles.preferred_name`; `member_profiles.preferred_name` is kept in sync by trigger; one page (`/profile`), `/account` redirects. | migration 075, profile/account pages |
| Hardship → tasks | Stop creating tasks; RLS on `hardship_requests` limited to treasurer, president (and owner/admin) and the requester; existing leaked tasks are cancelled & scrubbed in the migration. | migration 075, `app/api/hardship/route.ts` |
| Silent AI failure | `lib/ai-errors.ts` + `lib/client/ai-fetch.ts`: one JSON error shape (`{error, code}`), `aiConfigured()` check, toast on failure. Applied to travel planner, forms scan, Big/Little suggestions; Admin integration status reads the same check. | AI routes and their callers |
| UI bugs / polish | chip contrast, drawer backdrop on resize, board columns scroll/wrap, travel example attendees, tie ranks (`lib/ranking.ts` + test), branded 404, terminology helper `lib/terminology.ts`, placeholder year, module order from 1, "No budget set". | various |

## Phase 1 — Supabase advisors

Migration `076_security_hardening.sql`:
- `search_path = ''` on the 14 flagged functions (`set_updated_at`, `payments_set_parent_pay_token`,
  `protect_greekmatch_match`, `claim_scheduled_message`, and the ten `trg_notify_*` functions),
  bodies rewritten with `public.` prefixes. Same behaviour; the photo notification now also skips
  removed members and pending invites.
- `revoke execute … from public, anon, authenticated` on every trigger function in `public`
  (catalog loop). Triggers still fire: Postgres checks EXECUTE on a trigger function only when
  the trigger is created.
- Server-only helpers (`notify_member_user`, `notify_org_officers`, `reserve_ai_quota`,
  `reserve_sms_quota`, `end_impersonation_sessions`): service role only. All callers in the app
  use the service client; the notify helpers are only called from triggers.
- `claim_scheduled_message`: anon revoked, authenticated kept (the comms route claims with the
  user client; the function is SECURITY INVOKER, so RLS still applies).
- Other SECURITY DEFINER functions lose anon EXECUTE, with two **justified exceptions**:
  - `get_public_event` / `get_public_org_by_join_slug` power the public event and join pages.
    Reviewed: they return public-facing columns only; private, draft and cancelled events return
    nothing.
  - Any function an RLS policy calls (`is_org_*`, `org_role_in`, `event_org_id`, chat/storage
    helpers…). Policies without a `TO` role also apply to anon, and Postgres checks EXECUTE when
    it evaluates a policy, so revoking would turn "no rows" into a permission error on the public
    donate, form and join pages. These helpers only answer questions about the caller
    (`auth.uid()`), so anon always gets `false`.
  - The loop records who could call each function before and re-grants exactly that (minus
    anon), so no access is widened.

Migration `077_rls_performance.sql` (generated from the catalog in DO blocks):
- `auth.uid()` / `auth.jwt()` / `auth.role()` → `(select auth.…())` in every policy (72 flagged).
- Overlapping permissive policies: merged when they share table, command and roles and none is
  `FOR ALL` (Postgres ORs permissive policies anyway, so access is identical). For UPDATE the
  merged WITH CHECK uses each policy's own check, falling back to its USING, which is what
  Postgres does. **Left as is:** groups that mix a `FOR ALL` policy with a command-specific one —
  splitting `FOR ALL` per command is a larger rewrite; listed for Phase 2 review.
- An index for every foreign key that has none (153 flagged), named `idx_fk_<table>_<cols>`.
- Unused indexes (57): **not dropped** — production has little traffic, so "unused" is not
  evidence. Review after a semester of real use.
- Service-role-only tables (`ai_usage_daily`, `plaid_connections`,
  `platform_impersonation_sessions`, `platform_settings`, `sms_opt_outs`, `sms_usage_daily`,
  `stripe_webhook_events`): confirmed only touched through the service-role client; each gets a
  restrictive "no API access" policy and a table comment, so intent is visible and the linter is
  satisfied.
- Leaked password protection: **recommendation only — needs your go-ahead** (Auth → Providers →
  Email → "Prevent use of leaked passwords"). It's an auth setting, so it isn't changed here.

**Status (applied to production):** 074–077 were dry-run together against the live database
(rolled back), then applied in order. Dry-run checks: Phi Kappa Tau $2,750 of $4,950 collected
(56%, $8,550 unused credit), Kappa Alpha Order 83%; 4 hardship tasks cancelled and scrubbed;
an incomplete alcohol checklist is refused with the list of missing items, a complete one approves.
The dry-run caught one bug (075 built the blocker list with `text[] || 'literal'`, which Postgres
parses as an array literal) — fixed with `array_append` before applying.

Advisors after applying:
- Security: `function_search_path_mutable` 14 → 0. Remaining `*_security_definer_function_executable`
  findings are the justified exceptions above (RLS helpers and the two public-page RPCs, plus
  signed-in RPCs). `auth_leaked_password_protection` stays until it is turned on in the dashboard
  (approved by the owner; needs a paid plan).
- Performance: `auth_rls_initplan` 72 → 0; `unindexed_foreign_keys` 153 → 0;
  `multiple_permissive_policies` 313 → 297 — every remaining one involves a `FOR ALL` policy
  overlapping a command-specific one (largest: `sports_waivers`, `nme_progress`, `documents`,
  `member_profiles`, `photo_albums`, `study_hours`). Splitting those `FOR ALL` policies per command
  is a follow-up. `unused_index` rose to 210 because the new FK indexes have not been used yet;
  expected, review after real traffic.

## Phase 2 — shared foundations

**Done:** `lib/todos.ts` + "My to-dos" on Home (member and officer); `lib/activity.ts`,
`/api/activity`, `<ActivityTimeline>` on the event page, logging from risk approvals, task status
and reimbursements; aria-labels on all 28 icon-only buttons. Migration 078 (`org_positions`,
`org_position_holders`, `activity_events`, `org_position_user_ids()`) was dry-run (rolled back) and
then **applied to production**: it backfilled one "Owner" position per chapter with its current
owner. No chapter has other officer roles assigned yet.
Also done: `lib/client/mutate.ts` (`mutate()` for new code, `toastResponseError()` swapped into
33 existing "Failed to …" toasts so the server's reason is shown); calendar keyboard navigation.
Empty/loading/error components already existed in `components/ui/feedback.tsx` (`EmptyState`,
`ErrorState`, `Skeleton`, `PageSkeleton`) and are the standard.

Migration `078_foundations.sql`: `org_positions`, `org_position_holders`, `activity_events`
(RLS by `org_id`, FKs indexed), `tasks.assigned_role` etc. come in Phase 3.
- `lib/metrics/` — `loadFinanceSummary`, `loadMemberBalances`, `loadOrgMetrics`, health score.
- `lib/datetime.ts`, `lib/status.ts` (from Phase 0).
- `lib/todos.ts` — `getMemberTodos(supabase, orgId, memberId)` → forms to sign, dues owed, tasks
  (direct and by role), RSVPs pending, study-hours deficit, sanction obligations, NME modules.
  Rendered on Home as "My to-dos".
- `lib/activity.ts` — `logActivity()` used by mutations; `<ActivityTimeline entityType entityId>`.
- `components/ui/states.tsx` — standard empty/loading/error; `lib/client/mutate.ts` — toast wrapper.
- a11y: `aria-label` on icon-only buttons & sidebar links, `htmlFor` on form fields, keyboard
  support on boards (dnd-kit keyboard sensor) and calendar.

## Phase 3 — connect the modules

**Done (migration 079 dry-run with a full mixer scenario, then applied):** event hub links
(`events.expected_attendance/off_campus`, `tasks.assigned_position/blueprint_key`,
`forms.event_id`, `greek_travel_trips.event_id`, `reimbursements.budget_line_id`),
`lib/event-blueprint.ts` (tested), `lib/event-hub.ts` (`applyEventBlueprint`, run on event
create and from "Set up event plan"), `/api/events/[id]/hub`, `<EventHub>` tabs on the event page
(Risk, Tasks, Forms, Budget & reimbursements, Trip). Event forms feed "My to-dos".
**Deliberately not done:** a trigger writing paid reimbursements into `budget_lines.actual` — the
existing budget sync recomputes actuals and would double-count; linking via `budget_line_id` in
that sync — done: `splitReimbursementsForBudget` counts paid reimbursements on their linked line
once, event budgets only see their event's reimbursements and no dues, and "latest budget"
lookups skip event budgets. Hardship → payment plan done (approved plan requests create the plan).
Standards done (migration 080, dry-run then applied): `standards_cases.incident_report_id /
governance_meeting_id`, `sanction_obligations` (fines are charges, completed when paid; last
obligation closes a resolved case), member view `/standards/mine`, incident → case referral.
The event page now has top-level tabs: Overview, Plan (the hub above, with Day of and Debrief),
RSVPs and Photos.

Migration `079_module_links.sql`: every column/table in the brief (`greek_travel_trips.event_id`,
`reimbursements.budget_line_id`, `standards_cases.incident_report_id/governance_meeting_id`,
`sanction_obligations`, maintenance/study-hours/PNM/task/form columns, hardship → plan link),
FK indexes, RLS. Triggers: reimbursement paid → `budget_lines.actual`; sanction obligations
roll up and close the case; approved hardship → payment plan/adjustment.
`lib/event-hub.ts` — `applyEventBlueprint(event)` creates risk checklist (Phase 4 templates),
tasks from the type template (deadlines counted back from `starts_at`), required forms, trip,
budget. Event detail page gets tabs: Overview, RSVPs & check-in, Risk, Tasks, Forms,
Budget & reimbursements, Trip, Photos, Debrief.

## Phase 4 — interactive modules

**Risk done:** `risk_templates`, `risk_template_items` (seeded from `lib/risk-model.ts`; a test
checks they match), `risk_checklist_items` (proof: file / note / people), `risk_approvals`
(policy: only the role holder, as themselves). `risk_checklist_blockers` now covers items, proof
and approvals; triggers refuse approvals without proof, finalize on the last approval, reopen on
un-check or withdrawal. Dry-run on live data: approval refused without proof (listing exactly what
is missing), refused for the wrong role, approved after proof + President, reopened after
un-checking. 3 existing checklists backfilled into items (2 approved stay approved).
**Phase 4 done:** day-of mode and debrief (081); events needing sanction are held as drafts until
risk approval (083); tasks & positions (085); recruitment pipeline and bid votes (086 — **not yet
applied to production**); reimbursement routing and housing/maintenance (087); travel, forms and
study hours (088). Incident → standards case is in 080. Database tests:
`supabase/tests/database/11_sanction_and_phase4.test.sql`.

Migration `080_risk_templates.sql`: `risk_templates`, `risk_template_items`,
`risk_checklist_items`, `risk_monitor_assignments`, `risk_guest_list`, approvals; seed templates
for social/mixer/date party, philanthropy, tailgate, retreat/travel, recruitment, alcohol,
offsite, attendance > 100; backfill existing boolean checklists into items; server-side
`risk_approve(checklist)` RPC that computes tier and refuses until every required item has
proof; routing low → Risk Chair, high → President + Advisor. Day-of mode, debrief,
incident → standards case.
Later migrations add the remaining module features (tasks, recruitment, reimbursements, travel,
forms, standards, housing, study hours) in that priority order.

## Verification per phase
`npm run typecheck`, `npm run lint`, `npm test`, `npm run build`; unit tests for ledger math,
percentages, tie ranking, risk tiering, date helpers; changed pages loaded in a headless browser
(no-auth pages directly; signed-in pages need a test account — see notes).

## Advisors after 089 (2026-12-14)
- Performance: no warnings. `duplicate_index` 12 → 0 and `multiple_permissive_policies` 1 → 0
  (089). Only `unused_index` (INFO, 256) remains: most are foreign-key indexes on small tables that
  haven't been queried yet; review after a semester of real traffic.
- Security, justified and left as is:
  - `*_security_definer_function_executable`: the RLS helpers (`is_org_member`, `is_org_officer`,
    `is_org_admin`, `org_role_in`, …) must be callable by every role that queries a table whose
    policy uses them, or those queries fail instead of returning nothing. They only answer about
    the caller (`auth.uid()`), so for a signed-out caller they return false. `get_public_event` and
    `get_public_org_by_join_slug` are public on purpose (RSVP and join pages). `pnm_bid_vote_counts`
    and `cast_governance_ballot` check the caller's role inside.
  - `auth_leaked_password_protection`: a dashboard setting (Authentication → Policies), for the
    owner to turn on.

## Open questions
- Stripe donation checkout for a campaign that has ended: the public page now hides the form and
  says the campaign has ended, but `/api/philanthropy/checkout` still accepts it. Blocking it on
  the server touches payments, so it waits for approval.

## Drop later — needs approval
- `risk_checklists` boolean columns (after the template model has run for a while; every
  checklist now has items).
- `member_profiles.preferred_name` (after all readers use `profiles`).

## Rollout
1. Migrations 074–089 are all applied to production (086 and 089 on 2026-12-14).
2. Merge the open pull request (deploys from `main`).
3. Enable leaked password protection (Authentication → Policies).
