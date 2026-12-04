#!/usr/bin/env bash
# iOS build on the Mac mini without an interactive Apple sign-in.
#
# Expo's CLI manages certificates and provisioning profiles with an App Store
# Connect team API key when these are set (docs: "Trigger builds from CI"):
#   EXPO_ASC_API_KEY_PATH, EXPO_ASC_KEY_ID, EXPO_ASC_ISSUER_ID,
#   EXPO_APPLE_TEAM_ID, EXPO_APPLE_TEAM_TYPE
# Needed only when signing changes (a new capability, the yearly certificate);
# ordinary builds from the Expo connector need none of this.
#
# Values come from the environment, else from the 1Password item configured as
# ios.opItem in platform.config.json (fields key_id, issuer_id, path), read with
# a read-only service account (Keychain item ios.keychainService). The .p8
# itself stays a file on this Mac; nothing secret is printed or committed.
#
# Usage: build-ios-asc.sh [--check] [extra eas build args]
#   --check   resolve and validate the values, then stop (starts no build)
set -euo pipefail
TOOLING_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$TOOLING_DIR/src/env.sh"
: "${PC_IOS_OP_ITEM:?platform.config.json has no ios section}"

ITEM="${!PC_IOS_OP_ITEM_ENV:-$PC_IOS_OP_ITEM}"
CHECK=0
if [ "${1:-}" = "--check" ]; then CHECK=1; shift; fi

op_read() {
  if [ -z "${OP_SERVICE_ACCOUNT_TOKEN:-}" ] && command -v security >/dev/null 2>&1; then
    OP_SERVICE_ACCOUNT_TOKEN="$(security find-generic-password -s "$PC_IOS_KEYCHAIN_SERVICE" -w 2>/dev/null || true)"
    export OP_SERVICE_ACCOUNT_TOKEN
  fi
  command -v op >/dev/null 2>&1 || { echo "build-ios-asc: the 1Password CLI (op) is not installed; set EXPO_ASC_* yourself" >&2; return 1; }
  op read --no-newline "$ITEM/$1"
}

KEY_ID="${EXPO_ASC_KEY_ID:-$(op_read key_id)}"
ISSUER_ID="${EXPO_ASC_ISSUER_ID:-$(op_read issuer_id)}"
KEY_PATH="${EXPO_ASC_API_KEY_PATH:-$(op_read path)}"

# The saved path may be quoted and start with ~ (e.g. "~/Documents/Better Everyday/AuthKey_X.p8").
KEY_PATH="${KEY_PATH%\"}"; KEY_PATH="${KEY_PATH#\"}"
KEY_PATH="${KEY_PATH%\'}"; KEY_PATH="${KEY_PATH#\'}"
case "$KEY_PATH" in "~/"*) KEY_PATH="$HOME/${KEY_PATH#"~/"}" ;; esac

fail() { echo "build-ios-asc: $1" >&2; exit 1; }
[ -n "$KEY_ID" ] || fail "no key id"
[ -n "$ISSUER_ID" ] || fail "no issuer id"
[ -r "$KEY_PATH" ] || fail "cannot read the key file at: $KEY_PATH (a background process may be blocked from Documents; ~/.appstoreconnect is safer)"
grep -q "BEGIN PRIVATE KEY" "$KEY_PATH" || fail "the file at $KEY_PATH is not a .p8 private key"
case "$(basename "$KEY_PATH")" in *"$KEY_ID"*) ;; *) echo "build-ios-asc: note: the key file name does not contain the key id" >&2 ;; esac

export EXPO_ASC_API_KEY_PATH="$KEY_PATH" EXPO_ASC_KEY_ID="$KEY_ID" EXPO_ASC_ISSUER_ID="$ISSUER_ID"
export EXPO_APPLE_TEAM_ID="${EXPO_APPLE_TEAM_ID:-$PC_IOS_APPLE_TEAM_ID}"
export EXPO_APPLE_TEAM_TYPE="${EXPO_APPLE_TEAM_TYPE:-$PC_IOS_APPLE_TEAM_TYPE}"

echo "build-ios-asc: key file readable, key id and issuer id found, team $EXPO_APPLE_TEAM_ID"
if [ "$CHECK" = 1 ]; then exit 0; fi

cd "$PC_ROOT/$PC_IOS_MOBILE_DIR"
# EAS's capability sync sends Sign in with Apple settings Apple's API now rejects
# ("TIBURON_APP_CONSENT is not a valid value"); enable capabilities on the identifier
# in the Apple developer console instead. Set EXPO_NO_CAPABILITY_SYNC=0 to sync anyway.
export EXPO_NO_CAPABILITY_SYNC="${EXPO_NO_CAPABILITY_SYNC:-1}"
exec npx eas-cli@latest build -p ios --profile "$PC_IOS_EAS_PROFILE" --auto-submit --non-interactive "$@"
