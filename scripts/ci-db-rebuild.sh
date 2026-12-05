#!/usr/bin/env bash
# S860 (REVIEW-S857-TECHNICAL items 4 and 5): rebuild the database from
# supabase/migrations on a LOCAL Supabase, then run the SQL tests.
#
# Used by .github/workflows/db.yml. Locally: `supabase start` in an empty
# folder first (so it applies no migrations), then run this script.
# It refuses any address that is not on this machine.
set -euo pipefail

DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
ADMIN_URL="${ADMIN_URL:-postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres}"

for u in "$DB_URL" "$ADMIN_URL"; do
  case "$u" in
    *@127.0.0.1:*|*@localhost:*) ;;
    *) echo "REFUSED: $u is not a local database. This script must never touch production."; exit 2 ;;
  esac
done

cd "$(dirname "$0")/.."
PSQL=(psql -X -q -v ON_ERROR_STOP=1)

echo "== 1. platform baseline (what production has that no migration creates)"
"${PSQL[@]}" "$ADMIN_URL" -f supabase/ci/platform-baseline.sql

held=" $(grep -v '^#' supabase/ci/held-migrations.txt | awk 'NF {print $1}' | tr '\n' ' ') "
echo "== 2. migrations from zero (held: ${held})"
applied=0
for f in supabase/migrations/*.sql; do
  b="$(basename "$f")"
  if [[ "$held" == *" $b "* ]]; then echo "   skip (held) $b"; continue; fi
  if ! "${PSQL[@]}" "$DB_URL" -f "$f" > /tmp/migration.log 2>&1; then
    echo "::error file=$f::migration $b failed on a fresh database"
    cat /tmp/migration.log
    exit 1
  fi
  # The rebuilt database must never call production. 0245 schedules the
  # 15-minute timer against the live app: take it off straight away.
  if grep -q "cron.schedule" "$f"; then
    "${PSQL[@]}" "$DB_URL" -c "select cron.unschedule(jobname) from cron.job where jobname = 'vacantless-sweeps'" > /dev/null
  fi
  applied=$((applied + 1))
done
# Without the timer secret, notify_checkout_ready (0320) calls nothing either.
"${PSQL[@]}" "$DB_URL" -c "delete from vault.secrets where name = 'sweep_trigger_secret'" > /dev/null
echo "   applied $applied migrations"

echo "== 3. SQL tests"
"${PSQL[@]}" "$ADMIN_URL" -f supabase/tests/rls-money.sql

echo "== 4. schema fingerprint (compare with the same file run on production)"
psql -X "$ADMIN_URL" -f scripts/schema-fingerprint.sql
