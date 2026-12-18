#!/usr/bin/env bash
# Staging code recovery only. Both the current staging tip and an earlier
# known-good backend revision must be pinned. See docs/beta/STAGING.md.
set -euo pipefail
if [[ "${2:-}" != "staging" ]]; then
  echo "Only staging recovery is supported. See docs/beta/STAGING.md. No deployment was selected." >&2
  exit 2
fi
SHA="$1"
shift 2
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$ROOT/scripts/beta/release/staging.mjs" recover --restore "$SHA" "$@"
