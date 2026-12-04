#!/usr/bin/env bash
# Idempotently create the Cloudflare resources for one environment.
#   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... bootstrap-cloudflare.sh prod|staging
#
# Names and paths come from platform.config.json "cloudflare" (r2 and queue are optional).
#
# Creates (if missing): D1 database, R2 bucket, Queue (those configured). Analytics Engine
# datasets need no provisioning (created on first write). Prints the D1
# database_id to paste into the wrangler config, then the remaining steps.
# Token needs: Workers Scripts:Edit, D1:Edit, Workers R2 Storage:Edit,
# Queues:Edit (and Account Analytics:Read to query Analytics Engine).
set -euo pipefail
TOOLING_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$TOOLING_DIR/src/env.sh"
: "${PC_CLOUDFLARE_D1:?platform.config.json has no cloudflare section}"

ENVIRONMENT="${1:-}"
case "$ENVIRONMENT" in
  prod|production) SUFFIX=""; ENV_FLAG=() ;;
  staging) SUFFIX="-staging"; ENV_FLAG=(--env staging) ;;
  *) echo "usage: $0 prod|staging" >&2; exit 2 ;;
esac
: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN}"
: "${CLOUDFLARE_ACCOUNT_ID:?set CLOUDFLARE_ACCOUNT_ID}"
export WRANGLER_SEND_METRICS=false

cd "$PC_ROOT/$PC_CLOUDFLARE_API_DIR"
WRANGLER=(pnpm exec wrangler)

D1_NAME="${PC_CLOUDFLARE_D1}${SUFFIX}"
R2_NAME="${PC_CLOUDFLARE_R2:+$PC_CLOUDFLARE_R2$SUFFIX}"
QUEUE_NAME="${PC_CLOUDFLARE_QUEUE:+$PC_CLOUDFLARE_QUEUE$SUFFIX}"

echo "==> D1: $D1_NAME"
d1_id() {
  "${WRANGLER[@]}" d1 list --json 2>/dev/null |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const n=process.argv[1];const db=JSON.parse(s).find(d=>d.name===n);if(db)console.log(db.uuid)})' "$D1_NAME"
}
ID="$(d1_id || true)"
if [[ -z "$ID" ]]; then
  "${WRANGLER[@]}" d1 create "$D1_NAME" >/dev/null
  ID="$(d1_id)"
  echo "    created"
else
  echo "    exists"
fi

if [[ -n "$R2_NAME" ]]; then
  echo "==> R2: $R2_NAME"
  if "${WRANGLER[@]}" r2 bucket info "$R2_NAME" >/dev/null 2>&1; then
    echo "    exists"
  else
    "${WRANGLER[@]}" r2 bucket create "$R2_NAME" >/dev/null && echo "    created"
  fi
fi

if [[ -n "$QUEUE_NAME" ]]; then
  echo "==> Queue: $QUEUE_NAME"
  if "${WRANGLER[@]}" queues info "$QUEUE_NAME" >/dev/null 2>&1; then
    echo "    exists"
  else
    "${WRANGLER[@]}" queues create "$QUEUE_NAME" >/dev/null && echo "    created"
  fi
fi

cat <<MSG

D1 database_id for $ENVIRONMENT:
  $ID

Next:
  1. Paste it as "database_id" for $D1_NAME in $PC_CLOUDFLARE_WRANGLER_CONFIG ${SUFFIX:+(env.staging block)}
  2. pnpm --filter $PC_CLOUDFLARE_PNPM_FILTER exec wrangler d1 migrations apply DB --remote ${ENV_FLAG[*]:-}
  3. openssl rand -base64 32 | pnpm --filter $PC_CLOUDFLARE_PNPM_FILTER exec wrangler secret put $PC_CLOUDFLARE_OWNER_SECRET ${ENV_FLAG[*]:-}
  4. pnpm --filter $PC_CLOUDFLARE_PNPM_FILTER exec wrangler deploy ${ENV_FLAG[*]:-}
MSG
