#!/usr/bin/env bash
# Thin wrapper: the script lives in the platform tooling package (platform/packages/tooling/bin/bootstrap-cloudflare.sh).
# Configuration: platform.config.json at the repo root.
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PLATFORM_ROOT="${PLATFORM_ROOT:-$root}"
exec "$root/platform/packages/tooling/bin/bootstrap-cloudflare.sh" "$@"
