# Backlog implementation status

Tracked against `docs/feature-backlog.md` (67 numbered modules, 0–66).  
**Last updated:** Wave 25 on `cursor/wave25-build-clean-sweep-4a50`.  

See [pilot status](product-status.md) for launch readiness. The implementation notes below describe earlier backlog waves.

## Wave 25

| Module | Status | Notes |
|--------|--------|-------|
| Sports tryouts | ✅ | `/api/sports/tryouts`; page off client Supabase |
| Transition binders | ✅ | `/api/transition/binders` |
| Engagement / RSVPs | ✅ | `/api/events/rsvps` bulk |
| Attendance points | ✅ | `/api/member-points` |
| Reports exports | ✅ | All CSV types via REST |
| Alumni export | ✅ | `GET /api/alumni` |
| Waivers report | ✅ | `GET /api/waivers` |
| Code cleanup | ✅ | Dead files, API-only pages (see PR #42) |

## Wave 24

Active org in `org-access`, standards/travel/reports wiring, yearbook/GreekMatch guards.

## Product separation

| Product | Org type | Home | Notes |
|---------|----------|------|-------|
| **TouseGreek** | fraternity, sorority | `/dashboard` | Greek-only nav |
| **SportsOS** | `club_sports` | `/sports` | Tryouts, travel, waivers |
| **ClubOS** | `general_org` | `/club` | Elections, service hours |

See [migration instructions](../supabase/APPLY_MIGRATIONS.md) for the current release.
