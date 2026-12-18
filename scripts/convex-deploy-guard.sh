#!/usr/bin/env bash
# This covers the npm alias only. Direct CLI invocations bypass the alias.
if [[ "${1:-}" == "deploy" ]]; then
  cat >&2 <<'MSG'
blocked: bare `convex deploy` ignores CONVEX_DEPLOYMENT and targets whatever project the
deploy key points at. See docs/beta/STAGING.md for the named staging release process.
MSG
  exit 1
fi
if [[ "${1:-}" == "dev" && -n "${MODEL_FAKE:-}${EVAL_FAKES:-}" ]]; then
  echo "Remove fake model settings before pushing code." >&2
  exit 1
fi
exec npx convex "$@"
