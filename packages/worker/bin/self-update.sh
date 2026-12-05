#!/bin/bash
# Brings an app's worker checkout up to origin/<branch> and reinstalls (and rebuilds) when what the worker
# runs changed. Run by the worker itself while idle (createWorker's `selfUpdate`, or by hand).
#
#   self-update.sh --repo <dir> [--branch main] [--watch <path>]... [--build "<command>"] [--stamp <file>]
#
# --watch: repo paths whose change needs a reinstall/rebuild (default: the whole repo). Always included:
#   package.json, pnpm-lock.yaml.
# --build: run after `pnpm install` (e.g. "pnpm --filter @app/worker build"); none = nothing to build.
# --stamp: file holding the sha the running build was made from (default <repo>/.worker-built-sha).
#
# Exit 10: new code is in place and the worker should restart (launchd's KeepAlive starts it again).
# Exit 0: nothing to do (or only unwatched files moved: fast-forwarded, no restart).
# Anything else: the update failed and the running code stays.
set -euo pipefail

REPO=""
BRANCH="main"
BUILD=""
STAMP=""
WATCH=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) REPO="$2"; shift 2 ;;
    --branch) BRANCH="$2"; shift 2 ;;
    --watch) WATCH+=("$2"); shift 2 ;;
    --build) BUILD="$2"; shift 2 ;;
    --stamp) STAMP="$2"; shift 2 ;;
    *) echo "self-update: unknown argument $1" >&2; exit 2 ;;
  esac
done
[[ -n "$REPO" ]] || { echo "self-update: --repo is required" >&2; exit 2; }
cd "$REPO"
STAMP="${STAMP:-$REPO/.worker-built-sha}"

[[ "$(git rev-parse --abbrev-ref HEAD)" == "$BRANCH" ]] || { echo "not on $BRANCH; skipping"; exit 0; }
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "checkout has local changes; skipping"; exit 0; }
git fetch --quiet origin "$BRANCH"
HEAD_SHA="$(git rev-parse HEAD)"
REMOTE_SHA="$(git rev-parse "origin/$BRANCH")"
BUILT_SHA="$(cat "$STAMP" 2>/dev/null || true)"
if [[ "$HEAD_SHA" == "$REMOTE_SHA" && "$BUILT_SHA" == "$HEAD_SHA" ]]; then exit 0; fi
if [[ "$HEAD_SHA" != "$REMOTE_SHA" ]]; then
  if [[ "$BUILT_SHA" == "$HEAD_SHA" && ${#WATCH[@]} -gt 0 ]] &&
    git diff --quiet "$HEAD_SHA" "$REMOTE_SHA" -- "${WATCH[@]}" package.json pnpm-lock.yaml; then
    git merge --quiet --ff-only "origin/$BRANCH"
    git rev-parse HEAD >"$STAMP"
    echo "$BRANCH moved without worker changes; no restart"
    exit 0
  fi
  git merge --quiet --ff-only "origin/$BRANCH"
fi
# CI=true: without a TTY pnpm refuses to rebuild node_modules (e.g. after the
# checkout moved to another volume, which changes its store) unless told it
# runs unattended. Output goes to stderr so the caller logs the reason.
CI=true pnpm install --frozen-lockfile --reporter=append-only 1>&2
if [[ -n "$BUILD" ]]; then bash -c "$BUILD"; fi
git rev-parse HEAD >"$STAMP"
echo "updated to $(git rev-parse --short HEAD)"
exit 10
