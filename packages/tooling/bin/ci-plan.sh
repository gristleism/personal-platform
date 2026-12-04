#!/usr/bin/env bash
# Decides whether a CI job has anything to do, to save runner minutes.
#   scripts/ci-plan.sh check|e2e      writes run=true|false to $GITHUB_OUTPUT
#
# 1. Push to main of a merge commit whose tree is identical to its second
#    parent (the PR head, which merge-when-green requires to contain
#    main) and where this same job already passed on that head: nothing new to
#    test, so skip. The job still succeeds, so the staging deploy follows.
# 2. e2e only: skip when the change touches nothing the web build is made from.
# Any doubt (API error, unknown event) means run.
# The paths that count as "the app" are platform.config.json ci.appPaths.
set -uo pipefail
TOOLING_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$TOOLING_DIR/src/env.sh"
KIND="${1:?check or e2e}"
REPO="${GITHUB_REPOSITORY:?}"
SHA="${GITHUB_SHA:?}"
decide() { echo "run=$1" >> "${GITHUB_OUTPUT:-/dev/stdout}"; echo "ci-plan: $KIND run=$1 ($2)"; exit 0; }

APP_PATHS="$PC_CI_APP_PATHS_REGEX"

if [[ "${EVENT:-}" == "push" ]]; then
  commit="$(gh api "repos/$REPO/commits/$SHA" 2>/dev/null)" || decide true "cannot read commit"
  tree="$(jq -r '.commit.tree.sha' <<<"$commit")"
  parent2="$(jq -r '.parents[1].sha // empty' <<<"$commit")"
  if [[ -n "$parent2" ]]; then
    ptree="$(gh api "repos/$REPO/commits/$parent2" --jq '.commit.tree.sha' 2>/dev/null)" || ptree=""
    if [[ -n "$ptree" && "$ptree" == "$tree" ]]; then
      passed="$(gh api "repos/$REPO/commits/$parent2/check-runs?per_page=100" 2>/dev/null \
        | jq --arg n "${JOB_NAME:-}" '[.check_runs[] | select(.name == $n and .conclusion == "success")] | length')" || passed=0
      [[ "${passed:-0}" -gt 0 ]] && decide false "same tree as ${parent2:0:7}, where this job already passed"
    fi
  fi
fi

[[ "$KIND" == "e2e" ]] || decide true "always runs"

files=""
if [[ ( "${EVENT:-}" == "pull_request" || "${EVENT:-}" == "workflow_dispatch" ) && -n "${PR:-}" ]]; then
  files="$(gh api "repos/$REPO/pulls/$PR/files?per_page=100" --jq '.[].filename' 2>/dev/null)" || decide true "cannot list PR files"
  [[ "$(wc -l <<<"$files")" -ge 100 ]] && decide true "large PR"
elif [[ "${EVENT:-}" == "push" && -n "${BEFORE:-}" && "${BEFORE}" != 0000000* ]]; then
  cmp="$(gh api "repos/$REPO/compare/$BEFORE...$SHA" 2>/dev/null)" || decide true "cannot compare"
  files="$(jq -r '.files[].filename' <<<"$cmp")"
  [[ "$(jq '.files | length' <<<"$cmp")" -ge 300 ]] && decide true "large push"
else
  decide true "unknown event"
fi
[[ -n "$files" ]] || decide true "no file list"
if grep -Eq "$APP_PATHS" <<<"$files"; then decide true "touches the app or the shared package"; fi
decide false "no app, shared or lockfile change"
