#!/usr/bin/env bash
# Spanish Practice's one "is the work sound?" command: every script parses, the build turns content/ into
# public/data/ and bundles the Worker, and the unit tests pass. A few seconds, no network. The browser test
# (`npm run e2e`) is separate: run it for a UI change.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
[ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null
for f in src/*.js public/*.js public/js/*.js scripts/*.mjs scripts/*.cjs test/*.mjs test/e2e/*.cjs; do [ -e "$f" ] || continue; node --check "$f"; done
out=$(npm run build 2>&1) || { printf '%s\n' "$out" | tail -n 40; exit 1; }
out=$(npm test 2>&1) || { printf '%s\n' "$out" | tail -n 40; exit 1; }
