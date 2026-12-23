# Agent 19 (seed script only): local test chapter seed

Scope: only `scripts/seed-test-chapter.*`. No other Agent 19 work was done.

## Items

| Item | State | Files |
| --- | --- | --- |
| Fake Greek chapter, sports team and student club with one login per role | Fixed (new) | `scripts/seed-test-chapter.mjs` |
| Strict local-only guards | Fixed (new) | `scripts/seed-test-chapter.mjs` |
| Tests that the guards refuse non-local targets | Fixed (new) | `tests/unit/19-seed-guards.test.ts` |

No migration was needed.

## How to run

```bash
supabase start
SEED_TEST_PASSWORD=<test-only password, 12+ characters> node scripts/seed-test-chapter.mjs --local
```

Settings come from `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) and `SUPABASE_SERVICE_ROLE_KEY` when set, otherwise from `supabase status -o json`. The script never reads `.env` files. Every seed login uses the password given in `SEED_TEST_PASSWORD`; nothing about it is printed or stored in the repo.

## Groups and logins created

Emails follow `seed.<group>.<role>@example.test`. Names are clearly fake ("Test Chapter Treasurer").

- **Test Chapter (fake data)**, type `fraternity`, 18 logins: owner, president, vice_president, treasurer, secretary, social_chair, recruitment_chair, risk_manager, philanthropy_chair, alumni_chair, nme_chair, standards_chair, pr_chair, advisor, general_member, alumni, parent, university_admin (the app's `GREEK_ROLES`).
- **Test Sports Team (fake data)**, type `club_sports`, 13 logins: owner, captain, co_captain, coach, treasurer, travel_coordinator, equipment_manager, safety_officer, tryout_coordinator, player, alumni, parent, campus_rec_admin (`owner` plus the app's `SPORTS_ROLES`).
- **Test Student Club (fake data)**, type `general_org`, 18 logins with the same roles as the chapter.

Each login gets an auth user (email confirmed), a `profiles` row, a `member_profiles` roster row and an active `org_members` row. Officer seats in `org_position_holders` come from the existing membership trigger (migration 085), so 40 officer seats open in total.

## Guards (all must pass, otherwise it stops with a plain message and exit code 1)

- `--local` flag is required.
- Database address must be `localhost`, `127.0.0.1` or `[::1]` (after normal URL parsing), over http or https, with no user name or password in it.
- Refuses if the production project ref appears in the address, the key, a JWT key's `ref` claim, or any `SUPABASE*`, `DATABASE*` or `POSTGRES*` environment value (including base64 inside a JWT).
- Refuses any JWT key that carries a project `ref` (hosted keys do; local ones don't) and any JWT key whose role is not `service_role`.
- Refuses if `NODE_ENV` is production or any `VERCEL*` variable is set, even empty.
- Refuses without a `SEED_TEST_PASSWORD` of at least 12 characters.
- New-style `sb_secret_` keys carry no project ref, so for those the local-address check is the guard.

## How it was proved

- `tests/unit/19-seed-guards.test.ts` (14 tests): local targets pass; missing flag, hosted and look-alike addresses (`localhost.evil...`, `localhost.`, `user@host`, IPv4-mapped IPv6), production ref in address, key, JWT claim and env, hosted keys, anon keys, `NODE_ENV=production`, Vercel variables and missing settings all refuse; `main()` stops before importing the Supabase client; seed role lists match `GREEK_ROLES` and `SPORTS_ROLES`; one unique `example.test` login per role per group.
- Ran against a local Supabase started with the CLI (all migrations through 098 applied, after a local reset). Two runs in a row gave the same result: 3 groups, 49 logins, 49 roster rows, 40 officer seats, no duplicates. Signed in as the team coach through the local auth API; through row-level security that login saw only the team's 13 memberships.
- Manual refusal checks: no flag, production address, `VERCEL=1` and missing password each stopped with exit code 1.
- `npm run typecheck`, `npm run lint`, `npm test` (51 files, 431 tests, on integration after PR #171) and `npm run build` pass. `supabase test db` was not run, since no database files changed.
- A review subagent read the diff. Its findings (production key hidden in base64 inside an env var, untrimmed `NODE_ENV`, symlinked runs doing nothing, CLI errors hidden) were fixed and covered by tests.

## Changes needed in other people's files

- Optional: add `"seed:test-chapter": "node scripts/seed-test-chapter.mjs --local"` to `package.json` scripts. Not done, since `package.json` is outside this scope.

## Decisions

- **`.mjs`, not `.ts`:** matches the other files in `scripts/` and runs with plain `node`, no new tooling.
- **Owner on every group:** every real group has one (onboarding always makes the creator owner), and `SPORTS_ROLES` leaves it out.
- **Student club roles:** the app defines no club-only role list (club screens offer every role), so the club uses the chapter list.
- **Password from the environment:** no password lives in the repo or in output.
- **Idempotent by marker:** groups are found by `settings.seed_key`, logins by email. Reruns update seed rows in place; nothing is ever deleted. If two groups share a marker, it stops without changing anything.

## Changelog

Added a local-only script that fills a developer's own database with a fake fraternity chapter, a fake sports team and a fake student club, each with one test login for every role, so permissions can be checked by signing in as each role. It refuses to run against anything but a local database, never touches the live project and is safe to run more than once.
