#!/usr/bin/env bash
# Creates the tags listed in RELEASES that do not exist yet (see that file). Run by CI on a push to main,
# after the checks passed. Usage: scripts/tag-releases.sh [--dry-run]
# A line without a commit tags the commit on main's first-parent line that added it (the PR's merge commit),
# so a later run, or a run for a later push, tags the same commit.
# Needs a full clone (fetch-depth 0, tags fetched) and push rights on origin.
set -euo pipefail
cd "$(dirname "$0")/.."

dry=0
if [ "${1:-}" = "--dry-run" ]; then dry=1; shift; fi
main="$(git rev-parse "${MAIN_REF:-HEAD}^{commit}")"

new=()
while read -r tag commit _; do
  case "$tag" in ''|'#'*) continue ;; esac
  if ! [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then echo "RELEASES: bad tag '$tag' (vX.Y.Z)" >&2; exit 1; fi
  # A second word that is not a commit is the start of the note: the line has no commit.
  if [ -n "${commit:-}" ] && [[ "$commit" =~ ^[0-9a-f]{7,40}$ ]]; then
    sha="$(git rev-parse --verify --quiet "$commit^{commit}")" || { echo "RELEASES: $tag: unknown commit $commit" >&2; exit 1; }
  else
    sha="$(git log --first-parent --diff-merges=first-parent -s -n1 --format=%H -G "^$tag([[:space:]]|\$)" "$main" -- RELEASES)"
    [ -n "$sha" ] || { echo "RELEASES: $tag: no commit on main adds this line" >&2; exit 1; }
  fi
  if ! git merge-base --is-ancestor "$sha" "$main"; then echo "RELEASES: $tag: $sha is not on main" >&2; exit 1; fi
  if existing="$(git rev-parse --verify --quiet "refs/tags/$tag^{commit}")"; then
    if [ "$existing" != "$sha" ]; then echo "RELEASES: $tag already points at $existing, not $sha; tags are never moved" >&2; exit 1; fi
    continue
  fi
  echo "tag $tag -> $sha"
  new+=("$tag")
  if [ "$dry" = 0 ]; then git tag -a "$tag" "$sha" -m "$tag"; fi
done < RELEASES

if [ "${#new[@]}" = 0 ]; then echo "no new tags"; exit 0; fi
if [ "$dry" = 0 ]; then
  for t in "${new[@]}"; do git push origin "refs/tags/$t"; done
fi
