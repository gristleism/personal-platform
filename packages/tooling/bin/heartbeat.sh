#!/usr/bin/env bash
# Two-hourly health check of main and staging. Cheap on purpose: it builds nothing.
#
#   heartbeat.sh                    prints a report, exits 1 if anything is wrong
#
# Checks:
#   1. CI on the head of main finished and passed.
#   2. Staging /health answers and serves main's head (a mismatch only counts
#      once main's head is older than 20 minutes, to allow for a deploy).
#   3. With the API token: an authenticated request works, the */5 cron ran in
#      the last 15 minutes, and no server errors were logged in the last 2 hours
#      (GET /v1/errors), and the staging check passes (platform.config.json
#      stagingCheck: health, telemetry round trip, errors endpoint, and the app's own hook).
#
# Env: GITHUB_REPOSITORY (default: from git remote), STAGING_URL (default
# staging.url), and the API token variable named by env.apiToken in
# platform.config.json (optional; inside a Claude cloud session the proxy adds
# the token, so set it to "proxy" to run the authenticated checks without sending a header).
# Writes the report to $HEARTBEAT_REPORT (default heartbeat-report.md).
set -uo pipefail
TOOLING_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$TOOLING_DIR/src/env.sh"
TOKEN="$(pc_env "$PC_ENV_API_TOKEN")"

REPO="${GITHUB_REPOSITORY:-$(git remote get-url origin | sed -E 's#^.*github\.com[:/]##; s#\.git$##')}"
STAGING_URL="${STAGING_URL:-$PC_STAGING_URL}"
REPORT="${HEARTBEAT_REPORT:-heartbeat-report.md}"
problems=()
lines=()
ok() { lines+=("- ok: $*"); }
bad() { lines+=("- **PROBLEM**: $*"); problems+=("$*"); }

auth_curl() {
  if [[ "$TOKEN" == "proxy" ]]; then curl -sS --max-time 15 "$@"
  else curl -sS --max-time 15 -H "Authorization: Bearer $TOKEN" "$@"; fi
}

# 1. CI on main
head="$(gh api "repos/$REPO/commits/main" 2>/dev/null)" || head=""
main_sha="$(jq -r '.sha // empty' <<<"$head")"
main_date="$(jq -r '.commit.committer.date // empty' <<<"$head")"
if [[ -z "$main_sha" ]]; then
  bad "could not read the head of main from GitHub"
else
  runs="$(gh api "repos/$REPO/commits/$main_sha/check-runs?per_page=100" 2>/dev/null)" || runs='{"check_runs":[]}'
  # Same rule as merge-when-green: only the newest run of each check counts, and a
  # cancelled run is ignored when another run of that check exists (a re-run on
  # GitHub after the Mac runner stalled leaves the cancelled one behind).
  latest="$(jq --arg self "$PC_HEARTBEAT_CHECK_NAME" '[.check_runs | map(select(.name != $self)) | group_by(.name)[] | (map(select(.conclusion != "cancelled")) as $live | if ($live | length) > 0 then $live else . end) | max_by(.started_at // "")]' <<<"$runs")"
  failed="$(jq -r '[.[] | select(.status == "completed" and (.conclusion | IN("success","skipped","neutral") | not)) | "\(.name) \(.conclusion)"] | join("; ")' <<<"$latest")"
  pending="$(jq '[.[] | select(.status != "completed")] | length' <<<"$latest")"
  if [[ -n "$failed" ]]; then bad "main is red at ${main_sha:0:7}: $failed"
  elif [[ "$pending" != "0" ]]; then ok "CI still running on main ${main_sha:0:7}"
  else ok "CI green on main ${main_sha:0:7}"; fi
fi

# 2. Staging serves main
health="$(curl -sS --max-time 15 "$STAGING_URL/health" 2>/dev/null)" || health=""
staging_sha="$(jq -r '.version // empty' <<<"$health" 2>/dev/null)"
if [[ "$(jq -r '.ok // empty' <<<"$health" 2>/dev/null)" != "true" ]]; then
  bad "staging /health did not answer ok (got: ${health:0:120})"
elif [[ -n "$main_sha" && "$staging_sha" != "$main_sha" ]]; then
  age_min=$(( ( $(date +%s) - $(date -d "$main_date" +%s) ) / 60 ))
  if (( age_min > PC_DEPLOY_GRACE_MINUTES )); then bad "staging serves ${staging_sha:0:7} but main has been at ${main_sha:0:7} for ${age_min} min (deploy skipped or failed)"
  else ok "staging at ${staging_sha:0:7}, main ${main_sha:0:7} is ${age_min} min old (deploy in progress)"; fi
else
  ok "staging serves main ${staging_sha:0:7}"
fi

# 3. Authenticated checks
if [[ -n "$TOKEN" ]]; then
  code="$(auth_curl -o /dev/null -w '%{http_code}' "$STAGING_URL$PC_API_AUTH_PROBE_PATH" 2>/dev/null)" || code="000"
  if [[ "$code" == "200" ]]; then ok "authenticated request works"; else bad "authenticated GET $PC_API_AUTH_PROBE_PATH returned HTTP $code"; fi

  hours=$(( PC_HEARTBEAT_ERRORS_SINCE_MINUTES / 60 ))
  errs="$(auth_curl "$STAGING_URL/v1/errors?sinceMinutes=$PC_HEARTBEAT_ERRORS_SINCE_MINUTES&limit=50" 2>/dev/null)" || errs=""
  if jq -e '.errors' >/dev/null 2>&1 <<<"$errs"; then
    if [[ -n "${PC_HEARTBEAT_IGNORE_ERROR_PATTERN:-}" ]]; then
      # e.g. D1 refuses queries for a few seconds while a deploy applies migrations; that is not a fault.
      errs="$(jq --arg pat "$PC_HEARTBEAT_IGNORE_ERROR_PATTERN" '.errors |= map(select((.message // "") | test($pat) | not))' <<<"$errs")"
    fi
    n="$(jq '.errors | length' <<<"$errs")"
    if [[ "$n" == "0" ]]; then ok "no server errors in the last $hours hours"
    else bad "$n server error(s) in the last $hours hours, newest: $(jq -r '.errors[0] | "\(.source) \(.route // "") \(.message)"' <<<"$errs" | cut -c1-160)"; fi
    if [[ -n "${PC_HEARTBEAT_CRON_EXPRESSION:-}" ]]; then
      tick="$(jq -r --arg c "$PC_HEARTBEAT_CRON_EXPRESSION" '[.crons[] | select(.cron == $c)][0].lastOkAt // empty' <<<"$errs")"
      if [[ -z "$tick" ]]; then bad "the $PC_HEARTBEAT_CRON_LABEL has never reported a successful run"
      else
        tick_age=$(( ( $(date +%s) - $(date -d "$tick" +%s) ) / 60 ))
        if (( tick_age > PC_HEARTBEAT_CRON_MAX_AGE_MINUTES )); then bad "the $PC_HEARTBEAT_CRON_LABEL last succeeded ${tick_age} min ago"; else ok "$PC_HEARTBEAT_CRON_LABEL ran ${tick_age} min ago"; fi
      fi
    fi
  else
    ok "error log not available on staging yet (GET /v1/errors: ${errs:0:60})"
  fi

  # Staging check (platform.config.json stagingCheck); output lines that start with FAIL are the problems.
  if [[ -n "${PC_STAGING_CHECK_COMMAND:-}" ]]; then
    if [[ -z "${PC_STAGING_CHECK_REQUIRES:-}" || -x "$PC_ROOT/$PC_STAGING_CHECK_REQUIRES" ]]; then
      cmd="${PC_STAGING_CHECK_COMMAND/#pnpm /pnpm --silent }"
      chk="$(cd "$PC_ROOT" && env "$PC_ENV_API_URL=$STAGING_URL" NODE_USE_ENV_PROXY=1 NODE_NO_WARNINGS=1 bash -c "$cmd" 2>&1)"; chk_rc=$?
      if (( chk_rc == 0 )); then ok "staging contract check passed"
      else
        fails="$(grep -E '^FAIL ' <<<"$chk" | sed 's/^FAIL //' | paste -sd ';' - | cut -c1-300)"
        bad "staging contract check failed: ${fails:-${chk: -200}}"
      fi
    else
      lines+=("- skipped: staging contract check (dependencies not installed here)")
    fi
  fi
else
  lines+=("- skipped: authenticated checks (no $PC_ENV_API_TOKEN)")
fi

{
  if (( ${#problems[@]} )); then echo "## Heartbeat: ${#problems[@]} problem(s)"; else echo "## Heartbeat: all good"; fi
  echo; echo "$(date -u +%Y-%m-%dT%H:%MZ)"; echo
  printf '%s\n' "${lines[@]}"
} | tee "$REPORT"
(( ${#problems[@]} == 0 ))
