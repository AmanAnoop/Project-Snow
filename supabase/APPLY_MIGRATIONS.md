# Apply Supabase migrations (launch)

Run these SQL files **in strict numeric order** in the Supabase SQL Editor (or `psql` against your project).

Use the files in `supabase/migrations/` as the source of truth. The deployed app lists all expected migration filenames at `GET /api/ready`. The table below includes descriptions for earlier releases.

| # | File | Required for launch |
|---|------|---------------------|
| 001 | `migrations/001_schema.sql` | Yes |
| 002 | `migrations/002_greekmatch.sql` | Yes |
| 003 | `migrations/003_storage.sql` | Yes — storage buckets / policies |
| 004 | `migrations/004_notifications.sql` | Yes |
| 005 | `migrations/005_seed.sql` | **Deprecated** — no-op; demo chapter removed |
| 006 | `migrations/006_rollout_enhancements.sql` | Yes — reimbursement approval columns |
| 007 | `migrations/007_phase2_workspace.sql` | Yes |
| 008 | `migrations/008_phase3_engagement.sql` | Yes |
| 009 | `migrations/009_phase4_sports_interchapter_push.sql` | Yes |
| 010 | `migrations/010_notification_preferences.sql` | Yes |
| 011 | `migrations/011_payment_plans_rls.sql` | Yes |
| 012 | `migrations/012_parent_pay_hardship_recurring.sql` | Yes |
| 013 | `migrations/013_rush_interest_matcher.sql` | Yes |
| 014 | `migrations/014_pnm_relationships_rls.sql` | Yes |
| 015 | `migrations/015_onboarding_rpc.sql` | Yes — create/join org |
| 016 | `migrations/016_feature_fixes_rls.sql` | Yes |
| 017 | `migrations/017_backlog_wave.sql` | Yes |
| 018 | `migrations/018_wave3_social_alumni.sql` | Yes |
| 019 | `migrations/019_wave4_prompts_yearbook.sql` | Yes |
| 020 | `migrations/020_wave5_photo_album_link.sql` | Yes |
| 021 | `migrations/021_wave7_messages_thread.sql` | Yes |
| 022 | `migrations/022_wave8_platform_billing.sql` | Yes — `organizations.platform_plan` |
| 023 | `migrations/023_club_org.sql` | Yes if using ClubOS |
| 024 | `migrations/024_club_elections_goals.sql` | Yes for elections/service goals |
| 025 | `migrations/025_feature_fixes.sql` | Yes — budget lines, payment items, tasks RLS |
| 026 | `migrations/026_task_assignees_health.sql` | Yes — multi-assignee tasks |
| 027 | `migrations/027_travel_locations.sql` | Yes — SportsOS trip venues |
| 028 | `migrations/028_org_location_presets.sql` | Yes — saved venue presets |
| 029 | `migrations/029_budget_rls_archive.sql` | Yes — budget_lines RLS, archive |
| 030 | `migrations/030_tasks_recurring_columns.sql` | Yes — recurring tasks, attachments |
| 031 | `migrations/031_platform_settings.sql` | Yes — platform feature flags |
| 032 | `migrations/032_club_service_hours_org.sql` | Yes for ClubOS service hours |
| 033 | `migrations/033_remove_demo_org.sql` | Optional — deletes legacy demo org if present |
| 034 | `migrations/034_finance_layer.sql` | Yes — Plaid, finance_transactions, Stripe idempotency |
| 035 | `migrations/035_batch6_travel_standards.sql` | Yes — travel standards batch |
| 036 | `migrations/036_batch7_itinerary_subsidy.sql` | Yes — itinerary subsidy |
| 037 | `migrations/037_batch8_vendor_usage.sql` | Yes — vendor usage tracking |
| 038 | `migrations/038_batch9_collab_approvals.sql` | Yes — collab approvals |
| 039 | `migrations/039_batch10_study_hours.sql` | Yes — study hours table |
| 040 | `migrations/040_feature_repairs.sql` | Yes — Greek travel tables, event poll RLS |
| 041 | `migrations/041_injury_type.sql` | Yes — injury type on reports |
| 042 | `migrations/042_repairs_metadata.sql` | Yes — governance/risk metadata |
| 043 | `migrations/043_coaching_availability.sql` | Yes — coaching availability |
| 044 | `migrations/044_greek_travel_finance.sql` | Yes — Greek travel finance linkage |
| 045 | `migrations/045_governance_expected_attendees.sql` | Yes |
| 046 | `migrations/046_wave2_features.sql` | Yes |
| 047 | `migrations/047_bugfix_rls.sql` | Yes |
| 048 | `migrations/048_wave3_photos_albums.sql` | Yes |
| 049 | `migrations/049_wave4_completion.sql` | Yes |
| 050 | `migrations/050_sidebar_preferences.sql` | Yes — editable sidebar preferences |
| 051 | `migrations/051_chapter_os_fixes.sql` | Yes — task points, hardship RLS |
| 052 | `migrations/052_chapter_os_wave3.sql` | Yes — document folders, housing rent |
| 053 | `migrations/053_chapter_os_wave4_pnm_rsvp.sql` | Yes — PNM RSVP tokens |
| 054 | `migrations/054_ux_bugfixes.sql` | Yes — task points, Greek org discovery |
| 055 | `migrations/055_pilot_fixes.sql` | Yes — PNM eval RLS, photo albums |
| 056 | `migrations/056_schema_repairs.sql` | Yes — idempotent schema repairs |
| 057 | `migrations/057_finance_officer_rls.sql` | Yes — `is_org_finance_officer` + finance RLS repair |
| 058 | `migrations/058_photo_notify_vp.sql` | Yes — VP notified on photo approval requests |
| 059 | `migrations/059_engagement_events_phase1.sql` | Yes — event comments, point opportunities, event announcements |
| 060 | `migrations/060_engagement_media_tickets.sql` | Yes — photo likes/comments, gallery approval, point gates, tickets |
| 061 | `migrations/061_engagement_points_phase5.sql` | Yes — point opportunities, proof requests |
| 062 | `migrations/062_engagement_chats_phase4.sql` | Yes — group chats, DMs, reactions, read state |
| 063 | `migrations/063_tenant_isolation_lockdown.sql` | **Yes — security.** Tenant isolation: org, membership, storage and event policies. Safe to re-run. |
| 064 | `migrations/064_member_action_policies.sql` | **Yes — security and fixes.** Chat, points, RSVP/check-in, payments and reimbursement rules inside a chapter. Needs 063 first. Safe to re-run. |
| 066 | `migrations/066_sensitive_records_and_votes.sql` | **Yes — security.** Incident, discipline and injury records limited to the roles that handle them; secret ballots; chapter-only albums. Needs 063. Safe to re-run. |
| 067 | `migrations/067_sms_opt_outs.sql` | **Yes — compliance.** One opt-out list for every text; STOP now applies to members, parents and alumni. Safe to re-run. |
| 068 | `migrations/068_impersonation_sessions.sql` | **Yes — security.** Platform "view as chapter" sessions expire after an hour and their temporary membership is removed. Safe to re-run. |
| 069 | `migrations/069_invite_claim_on_join.sql` | **Yes — fix.** Joining links the roster row a member was invited or imported as (no more duplicates) and applies a non-executive invited role. Needs 063. Safe to re-run. |
| 065 | `migrations/065_derived_member_status.sql` | **Yes — fix.** Roster payment status and attendance rate are derived from payments and check-ins (they never updated before). Backfills existing rows. Safe to re-run. |

Migrations 070 and up are not listed one by one: apply every file in `migrations/` in number order.

**New migrations must use a number higher than every migration already on `main`.** Merging to `main` deploys them to production, and Supabase refuses a file numbered below the last one it applied. The highest number on `integration` is 227, so a new file starts at 228 or above, inside the range its job was given.

**Do not apply a repo migration to production by hand or through a tool.** That records it under a timestamp instead of its file number, and every later deploy then stops with "Remote migration versions not found in local migrations directory".

**If migration 034 failed partway** (error: `function is_org_finance_officer does not exist`), run `057_finance_officer_rls.sql` to repair finance policies.

After apply:

1. Enable Auth email templates in Supabase dashboard.
2. Create Storage buckets from `003_storage.sql` policies if not auto-created.
3. Set all env vars from `config/keys/keys.env.example` and run `npm run launch:check`.

Verify app: `GET https://your-domain.com/api/ready` → `"status": "ok"`.

## Local database and RLS tests

The repo now has a Supabase CLI config (`supabase/config.jsonc`). With Docker running:

```bash
supabase start        # applies every migration to a fresh local Postgres
supabase test db      # runs the pgTAP tenant-isolation tests in supabase/tests/database
supabase stop
```

Every migration applies cleanly from scratch this way. CI runs the same two commands on every pull request.
