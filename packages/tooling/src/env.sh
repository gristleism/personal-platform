# Sourced by the bash tools: loads platform.config.json as PC_* variables.
# Needs TOOLING_DIR (the package directory) to be set by the caller.
eval "$(node "$TOOLING_DIR/bin/platform-config.mjs" env)" || { echo "platform tooling: platform.config.json is missing or invalid" >&2; exit 2; }
# Value of the environment variable whose NAME is $1 (empty when unset).
pc_env() { local n="$1"; printf '%s' "${!n:-}"; }
