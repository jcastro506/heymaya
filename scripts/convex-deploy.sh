#!/usr/bin/env bash
#   npm run deploy:staging   -> the staging-only wrapper in docs/beta/STAGING.md
#   npm run deploy:prod      -> the Convex production project (branch `creator-main`, later `main`)
#
# Scar tissue: on 2026-08-11 a bare `npx convex deploy` run from the staging branch shipped
# 27 unreleased commits to production, because that command ignores CONVEX_DEPLOYMENT.
# The npm alias also blocks the bare command. Direct CLI invocations bypass it.
set -euo pipefail

target="${1:-}"
case "$target" in
  staging)
    shift
    exec bash "$(dirname "$0")/convex-staging.sh" "$@"
    ;;
  production) key_var="CONVEX_DEPLOY_KEY_PRODUCTION"; allowed_branches="creator-main main" ;;
  *) echo "usage: $0 staging|production" >&2; exit 2 ;;
esac

if [[ -n "${MODEL_FAKE:-}${EVAL_FAKES:-}" ]]; then
  echo "Remove fake model settings before deploying." >&2
  exit 1
fi

branch="$(git rev-parse --abbrev-ref HEAD)"
if ! grep -qw -- "$branch" <<<"$allowed_branches"; then
  echo "refusing: branch '$branch' may not deploy to $target (allowed: $allowed_branches)" >&2; exit 1
fi
if [[ -n "$(git status --porcelain)" ]]; then
  echo "refusing: working tree is not clean" >&2; exit 1
fi
git fetch -q origin "$branch"
if [[ "$(git rev-parse HEAD)" != "$(git rev-parse "origin/$branch")" ]]; then
  echo "refusing: local $branch is not in sync with origin/$branch" >&2; exit 1
fi
if [[ -z "${!key_var:-}" ]]; then
  echo "refusing: $key_var is not set (a project deploy key from the Convex dashboard)" >&2; exit 1
fi

deployment_name="$(CONVEX_DEPLOY_KEY="${!key_var}" npx convex deployment 2>/dev/null || true)"
echo "About to deploy branch '$branch' (${GITHUB_SHA:-$(git rev-parse --short HEAD)}) to $target${deployment_name:+ [$deployment_name]}."
if [[ "$target" == "production" && -z "${CI:-}" ]]; then
  read -r -p "Type the word 'production' to continue: " confirm
  [[ "$confirm" == "production" ]] || { echo "aborted" >&2; exit 1; }
fi

CONVEX_DEPLOY_KEY="${!key_var}" npx convex deploy --yes
