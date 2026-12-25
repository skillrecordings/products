#!/usr/bin/env bash
# Runs every test in this package, from the built packages.
#
# The *.mysql.test.ts files need an empty MySQL 8 server of their own:
#   DATABASE_TEST_MYSQL_SERVER=mysql://root@127.0.0.1:47331 pnpm test
# Without one they are skipped, except on GitHub Actions, where that fails.
set -euo pipefail
cd "$(dirname "$0")/.."

# Whatever database this shell or CI job points at, no test may reach it.
export DATABASE_URL=mysql://root@127.0.0.1:1/none

server=${DATABASE_TEST_MYSQL_SERVER:-}
if [ -n "$server" ]; then
  if ! [[ $server =~ ^mysql://root@127\.0\.0\.1:[0-9]{4,5}$ ]] || [[ $server == *:3306 ]]; then
    echo 'DATABASE_TEST_MYSQL_SERVER must be mysql://root@127.0.0.1:<port>, and not port 3306, so that no test writes to a real database.' >&2
    exit 1
  fi
  export TEAM_SEATS_MYSQL_URL=$server/products_team_seats
  export UPGRADE_ONCE_MYSQL_URL=$server/products_upgrade_once
  for url in "$TEAM_SEATS_MYSQL_URL" "$UPGRADE_ONCE_MYSQL_URL"; do
    DATABASE_URL=$url prisma db push --skip-generate
  done
elif [ "${GITHUB_ACTIONS:-}" = true ]; then
  echo 'Set DATABASE_TEST_MYSQL_SERVER: without it the refund and team tests are skipped.' >&2
  exit 1
fi

tsx --test test/*.test.ts
