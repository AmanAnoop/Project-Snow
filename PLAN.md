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
- `revoke execute … from public, anon, authenticated` on every trigger function (`trg_*`,
  `protect_*`, `check_member_profile_user`, `handle_new_user`, `greekmatch_create_match_on_like`,
  `payments_set_parent_pay_token`, `set_updated_at`) and on `notify_member_user`,
  `notify_org_officers`, `claim_scheduled_message` (server/cron only, uses service role).
  Triggers still fire: trigger functions run with the table owner's rights, not the caller's.
- Revoke `anon` on RLS helpers (`is_org_*`, `org_role*`, `event_org_id`, chat/storage helpers,
  `greekmatch_*`). They stay executable for `authenticated` because RLS policies call them —
  **justified exception** (they only answer questions about the caller).
- `get_public_event` / `get_public_org_by_join_slug` stay public; reviewed: they return only
  public-facing columns (see migration comments) — private events return nothing.
- `search_path = ''` on the 14 flagged functions (bodies rewritten with `public.` prefixes).

Migration `077_rls_performance.sql`:
- Rewrites flagged policies with `(select auth.uid())` generated from `pg_policies` in a DO block
  (text replace of `auth.uid()` → `(select auth.uid())`, same for `auth.jwt()`), so every flagged
  policy is fixed without hand-copying 72 definitions.
- Indexes for every unindexed foreign key (generated in a DO block from `pg_constraint`).
- Overlapping permissive policies: merged where the pairs are the same command and the same role
  set (DO block that ORs them into one policy). Policies with different commands are left alone.
- Unused indexes: **not dropped** — production has little traffic so "unused" is not evidence.
  Listed for review after a semester of real use.
- Service-role-only tables (`ai_usage_daily`, `plaid_connections`, `platform_impersonation_sessions`,
  `platform_settings`, `sms_opt_outs`, `sms_usage_daily`, `stripe_webhook_events`): confirmed only
  touched through the service-role client; documented with `comment on table` and an explicit
  restrictive "deny all" policy so the linter is satisfied and intent is visible.
- Leaked password protection: **recommendation only** — needs your go-ahead (Auth setting).

## Phase 2 — shared foundations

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

## Drop later — needs approval
- `risk_checklists` boolean columns (after the template model has run for a while).
- `member_profiles.preferred_name` (after all readers use `profiles`).

## Rollout
1. Apply migrations `074…` in order (Supabase SQL editor or `supabase db push`).
2. Deploy this branch.
3. Optional: enable leaked password protection (Auth → Providers → Email).
