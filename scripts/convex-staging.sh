#!/usr/bin/env bash
# Both staging aliases use the same pinned source and named deployment.
# Without --apply this only checks a private offline source export.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$ROOT/scripts/beta/release/staging.mjs" publish "$@"
