#!/bin/sh
# Use only on an isolated Linux CI agent. Exercise the real broker and a tmpfs DB.
set -eu
project="lg-ci-$(node -e 'console.log(crypto.randomUUID())')"
mkdir -p .local/reports
# Compose reads shell variables first. Never reuse the lab's secrets.
random_key() { node -e 'console.log(crypto.randomBytes(32).toString("hex"))'; }
DB_PASSWORD=$(random_key)
APP_PASSWORD=$(random_key)
WRITER_TOKEN=$(random_key)
OPERATOR_TOKEN=$(random_key)
VIEWER_TOKEN=$(random_key)
export DB_PASSWORD APP_PASSWORD WRITER_TOKEN OPERATOR_TOKEN VIEWER_TOKEN
dc() { docker compose --env-file /dev/null -p "$project" -f compose.yaml -f compose.test.yaml -f deploy/ci/compose.yaml "$@"; }
cleanup() { dc down --timeout 20; }
trap cleanup EXIT
trap 'exit 1' INT TERM
dc up -d --wait kafka testdb
dc run --rm --build proof > .local/reports/race.log 2>&1 || {
    cat .local/reports/race.log
    exit 1
}
cat .local/reports/race.log
