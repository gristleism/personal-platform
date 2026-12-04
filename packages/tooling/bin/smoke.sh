#!/usr/bin/env bash
# Smoke test a deployed (or local) API.
#   smoke.sh <base-url>
# Checks GET /health; if the API token variable (platform.config.json env.apiToken)
# is set, also the authenticated endpoint api.authProbePath.
# Exits non-zero on any failure. Retries briefly to ride out deploy propagation.
set -euo pipefail
TOOLING_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$TOOLING_DIR/src/env.sh"
TOKEN="$(pc_env "$PC_ENV_API_TOKEN")"

BASE_URL="${1:-$(pc_env "$PC_ENV_API_URL")}"
if [[ -z "$BASE_URL" ]]; then
  echo "usage: $0 <base-url>   (or set $PC_ENV_API_URL)" >&2
  exit 2
fi
BASE_URL="${BASE_URL%/}"
EXPECT_VERSION="${EXPECT_VERSION:-}"   # optional: fail unless /health reports this version
ATTEMPTS="${SMOKE_ATTEMPTS:-5}"

fail() { echo "smoke: FAIL - $*" >&2; exit 1; }

health=""
for ((i = 1; i <= ATTEMPTS; i++)); do
  if health="$(curl -fsS --max-time 10 "$BASE_URL/health")"; then
    if [[ -z "$EXPECT_VERSION" || "$health" == *"\"version\":\"$EXPECT_VERSION\""* ]]; then
      break
    fi
  fi
  health=""
  [[ $i -lt $ATTEMPTS ]] && sleep $((i * 2))
done
[[ -n "$health" ]] || fail "GET /health did not succeed${EXPECT_VERSION:+ with version $EXPECT_VERSION} after $ATTEMPTS attempts"
[[ "$health" == *'"ok":true'* ]] || fail "GET /health returned: $health"
echo "smoke: /health ok -> $health"

if [[ -n "$TOKEN" ]]; then
  code="$(curl -sS --max-time 10 -o /tmp/smoke-topics.$$ -w '%{http_code}' \
    -H "Authorization: Bearer $TOKEN" "$BASE_URL$PC_API_AUTH_PROBE_PATH")" || fail "GET $PC_API_AUTH_PROBE_PATH request error"
  body="$(cat /tmp/smoke-topics.$$ 2>/dev/null || true)"; rm -f /tmp/smoke-topics.$$
  [[ "$code" == "200" ]] || fail "GET $PC_API_AUTH_PROBE_PATH -> HTTP $code: $body"
  echo "smoke: $PC_API_AUTH_PROBE_PATH ok (authenticated)"

  code="$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$BASE_URL$PC_API_AUTH_PROBE_PATH")" || true
  [[ "$code" == "401" ]] || fail "unauthenticated GET $PC_API_AUTH_PROBE_PATH expected 401, got $code"
  echo "smoke: auth enforced (401 without token)"
else
  echo "smoke: $PC_ENV_API_TOKEN not set, skipping authenticated checks"
fi
echo "smoke: PASS"
