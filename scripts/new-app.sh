#!/usr/bin/env bash
# Make a new app on the platform:
#   scripts/new-app.sh <dest> [copier args, e.g. --data app_name="Health Tracker" --defaults]
#
# 1. copier copy of this checkout's committed HEAD (template/, questions in copier.yml)
# 2. platform/ vendored from the same commit (platform-vendor update), pinned to its tag if HEAD is tagged
# 3. the platform's migrations copied into apps/api/migrations (the app owns them from then on)
# 4. pnpm install (writes the lockfile) and `wrangler types` for apps/api
# 5. git init + a first commit, unless <dest> is already inside a git repo or NEW_APP_NO_GIT=1
#
# The answers file records the template source as $PLATFORM_TEMPLATE_SRC (default the GitHub repo), so
# `copier update` in the app later works from GitHub. NEW_APP_NO_INSTALL=1 stops after step 3.
set -euo pipefail

if [[ $# -lt 1 || "$1" == -* ]]; then
  echo "usage: $0 <dest> [copier args...]" >&2
  exit 2
fi
dest="$1"
shift
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
src_url="${PLATFORM_TEMPLATE_SRC:-https://github.com/gristleism/personal-platform}"
copier_bin="$(command -v copier || echo "$HOME/.local/bin/copier")"
[[ -x "$copier_bin" ]] || { echo "new-app: copier not found (pipx install copier)" >&2; exit 1; }
[[ -e "$dest" && -n "$(ls -A "$dest" 2>/dev/null)" ]] && { echo "new-app: $dest exists and is not empty" >&2; exit 1; }

if [[ -n "$(git -C "$here" status --porcelain)" ]]; then
  echo "new-app: note: $here has uncommitted changes; the app is made from the last commit" >&2
fi
sha="$(git -C "$here" rev-parse HEAD)"
ref="$(git -C "$here" describe --tags --exact-match HEAD 2>/dev/null || echo "$sha")"

echo "new-app: copier copy ($ref) -> $dest"
"$copier_bin" copy --trust --vcs-ref "$sha" "$@" "$here" "$dest"
mkdir -p "$dest"
dest="$(cd "$dest" && pwd)"

# Record the public source and the readable ref for `copier update`.
answers="$dest/.copier-answers.yml"
if [[ -f "$answers" ]]; then
  sed -i.bak -e "s#^_src_path: .*#_src_path: $src_url#" "$answers" && rm -f "$answers.bak"
fi

echo "new-app: vendoring platform/ at $ref"
node "$here/packages/tooling/bin/vendor.mjs" update --root "$dest" --from "$here" --ref "$ref"

mkdir -p "$dest/apps/api/migrations"
cp "$dest/platform/packages/api/migrations/"*.sql "$dest/apps/api/migrations/"

if [[ "${NEW_APP_NO_INSTALL:-}" == "1" ]]; then
  echo "new-app: done (no install). Next: cd $dest && pnpm install && pnpm --filter @app/api cf-typegen"
  exit 0
fi

echo "new-app: pnpm install"
(cd "$dest" && pnpm install --config.manage-package-manager-versions=false)
echo "new-app: wrangler types"
(cd "$dest" && WRANGLER_SEND_METRICS=false pnpm --filter @app/api cf-typegen >/dev/null)

if [[ "${NEW_APP_NO_GIT:-}" != "1" ]] && ! git -C "$dest" rev-parse --git-dir >/dev/null 2>&1; then
  git -C "$dest" init -q -b main
  git -C "$dest" add -A
  ident=()
  git -C "$dest" config user.name >/dev/null || ident+=(-c user.name="new-app")
  git -C "$dest" config user.email >/dev/null || ident+=(-c user.email="new-app@localhost")
  git -C "$dest" "${ident[@]}" commit -q -m "New app from personal-platform $ref"
fi
echo "new-app: done. cd $dest && pnpm verify"
