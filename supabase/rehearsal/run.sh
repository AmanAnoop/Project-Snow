#!/usr/bin/env bash
# Rehearses the next release on a throwaway database, with made-up rows only.
#   1. builds the database the way the live one is (the migrations at LIVE_COMMIT)
#   2. adds the rows in rows.sql
#   3. applies every newer migration, in number order
#   4. compares every row, the totals and the two rent lists with expected/
# After a release, set LIVE_COMMIT to the commit that went live.
# For GitHub's checks. It replaces the local Supabase database, so don't run it on a computer that has one in use.
set -euo pipefail
LIVE_COMMIT=762e70af56c6f05ed45aee0bfbe0bcd5cb2f6013
cd "$(dirname "$0")/../.."
HERE=supabase/rehearsal
OUT=$(mktemp -d)
[ "${CI:-}" = true ] || { echo "This is for GitHub's checks."; exit 1; }

sql() { docker exec -i supabase_db_TouseOS psql -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt -F ' | ' "$@"; }
# A list query as text: the chosen columns, in a fixed order.
list() { { echo "SELECT $2 FROM ("; grep -v '^--' "$HERE/$1.sql" | sed 's/;$//'; echo ") q ORDER BY 1, 2, 3, 4;"; } | sql; }

echo "== The live database"
if ! git diff --quiet --diff-filter=MD "$LIVE_COMMIT" -- supabase/migrations; then
  echo "A migration that is already live was changed or removed:"
  git diff --name-only --diff-filter=MD "$LIVE_COMMIT" -- supabase/migrations
  exit 1
fi
mv supabase/migrations "$OUT/new"
git archive "$LIVE_COMMIT" supabase/migrations | tar -x
supabase start -x studio,imgproxy,vector,logflare,edge-runtime,supavisor,realtime,inbucket,postgres-meta
sql < "$HERE/rows.sql"
sql < "$HERE/snapshot.sql"
sql < "$HERE/totals.sql" > "$OUT/totals-before.txt"
list rent-check "result, person, bill_for, marks, months_2, months_1" > "$OUT/rent-check.txt"

echo "== The newer migrations"
rm -r supabase/migrations
mv "$OUT/new" supabase/migrations
supabase migration up --local --include-all
sql < "$HERE/changes.sql" > "$OUT/changes.txt"
sql < "$HERE/totals.sql" > "$OUT/totals-after.txt"
list rent-after "result, person, bill_for, marks, months_on_the_bill, months_it_holds" > "$OUT/rent-after.txt"
sql -c 'DROP SCHEMA rehearsal CASCADE'

failed=0
same() {
  echo "== $3"
  if diff -u "$1" "$2"; then echo "As expected."; else failed=1; fi
}
same "$OUT/totals-before.txt" "$OUT/totals-after.txt" "Totals before and after"
same "$HERE/expected/changes.txt" "$OUT/changes.txt" "Rows the migrations changed"
same "$HERE/expected/rent-check.txt" "$OUT/rent-check.txt" "Rent list before"
same "$HERE/expected/rent-after.txt" "$OUT/rent-after.txt" "Rent list after"
[ "$failed" = 0 ] || { echo "Something differs. If the change is meant, update supabase/rehearsal/expected and say why in the pull request."; exit 1; }
