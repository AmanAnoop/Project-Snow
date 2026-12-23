# Claude Duet status

Each Claude Duet worker keeps its own section below. Edit only your own section.
Times are UTC. No sensitive details here.

<!-- agent-08:start -->
## Agent 08: Events, risk and travel

- **Assignment:** Agent 08 fix list (events, risk, travel), item 8 and the 08 permission step. Migrations 150-159 (used 150-158).
- **Branch:** `duet/agent-08-permissions` (from `integration` at 85d7cea, pushed, no PR, for the combined Agent 14 branch). Earlier: `duet/agent-08-events-risk-travel` (#177, merged) and `duet/agent-08-private-columns` (in #186).
- **Started:** 2026-12-22T23:53Z
- **Updated:** 2026-12-23T02:10Z
- **State:** Item 8 and the permission step done and checked locally (typecheck, lint, 532 unit tests, local route tests 8 of 8, build, 19 database test files with 652 checks). Migration 158.
- **Access changes:** door check-in, walk-ins and ticket scans need `scan_tickets` for that event: seats with `scan_tickets` and one-night helpers named by the President or owner gain it; treasurer, alumni chair, standards chair, advisor, travel coordinator, equipment manager and safety officer lose it. Event polls and survey results need `manage_events` (same roles lose them). One-night incident helpers see and update only that event's reports. Trips keep `manage_travel` or `edit_roster`. Recruit lists, votes and survey answers stay as private as before.
- **Claims check:** `docs/agents/claims.md` not on `integration`; nothing yielded.
- **Blockers:** none.
- **PR:** #177 (merged). Permission branch has no PR by request.
<!-- agent-08:end -->

<!-- agent-14:start -->
## Agent 14: People, home and settings

- **Assignment:** Agent 14 permission step (settings, admin, roster), then combine the 05, 08 and 14 permission branches into one PR to `integration`.
- **Branches:** `duet/agent-14-permissions` (from `integration` at 85d7cea, pushed, no PR). Earlier: `duet/agent-14-people-home-settings` and `duet/agent-14-private-columns` (both merged).
- **Started:** 2026-12-23T01:43Z (permission step)
- **Updated:** 2026-12-23T01:54Z
- **State:** 14 permission step done and checked locally (typecheck, lint, 548 unit tests, build, 19 database test files). Migration 219. Waiting for the 05 and 08 permission branches to combine.
- **Access changes:** no role gains or loses access. A custom seat that holds `manage_org_settings` or `edit_roster` now counts for chapter settings, the admin dashboard, roster edits, invites, import and join night. A suspended member no longer edits the roster. The invite code (owner, president, advisor) and the reimbursement limit (owner, president) keep their own checks.
- **Claims check:** `docs/agents/claims.md` not on `integration`; nothing yielded.
- **Blockers:** none for 14. Combined PR waits on the 05 and 08 branches.
- **PRs:** #179 merged, #181 merged, #189 closed (superseded by #190)
<!-- agent-14:end -->

<!-- agent-05:start -->
## Agent 05: Messages and alerts

- **Assignment:** Agent 05 fix list (messages, alerts, chats) and the permission step. Migrations 120-124 used (range 120-129).
- **Fix list:** PR https://github.com/AmanAnoop/Project-Snow/pull/180, merged into `integration` 2026-12-23T01:12Z.
- **Permission step:** branch `duet/agent-05-permissions` (from `integration` at 85d7cea), pushed 2026-12-23. No PR by request: the Agent 14 worker combines it.
- **Started:** 2026-12-22T23:53Z
- **Updated:** 2026-12-23T02:00Z
- **State:** Done. Typecheck, lint, unit tests, build and `supabase test db` pass locally.
- **Claims check:** `docs/agents/claims.md` does not exist on `integration`; nothing was yielded.
- **Blockers:** none.
- **Merge order:** Agent 14 merges after 05.
<!-- agent-05:end -->

<!-- agent-19-seed:start -->
## Agent 19 (seed script only): Local test chapter seed

- **Assignment:** only `scripts/seed-test-chapter.*`: fake chapter, team and club with one login per role, strict local-only guards. No other Agent 19 work.
- **Branches:** `duet/19-seed-test-chapter`, `duet/19-seed-revisions` (both from `integration`)
- **Started:** 2026-12-22T23:53Z
- **Updated:** 2026-12-23T00:37Z
- **State:** done. Both PRs merged into integration (not by this worker); checks green; worker report kept private, not in the repo.
- **Claims check:** `docs/agents/claims.md` does not exist on `integration`; nothing was yielded.
- **Blockers:** none.
- **PRs:** https://github.com/AmanAnoop/Project-Snow/pull/173 (merged), https://github.com/AmanAnoop/Project-Snow/pull/176 (merged)
<!-- agent-19-seed:end -->
