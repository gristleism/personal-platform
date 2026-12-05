#!/usr/bin/env bash
# The only way to merge a pull request in this repo.
#
#   scripts/merge-when-green.sh <pr-number> [--wait] [--update]
#
# Merges the PR only if its head already contains the current base branch AND
# every check on that exact head passed. CI does not run on every push: when
# the head is current and has no checks yet, this script starts CI on it. Two
# PRs that are each green against an older main can break main together; this
# closes that gap.
#
#   --update   if the head is behind the base and the PR's branch is checked out
#              here with a clean tree, merge the base in and push (CI then
#              re-runs on the new head).
#   --wait     poll the checks (every 20 s, up to 20 min) instead of returning.
#              Without it the script makes one pass, so an agent can end its
#              turn and run it again when the CI event arrives.
#
# CI runs on the self-hosted runners by default (free minutes) and waits for
# them however busy they are: GitHub-hosted minutes are billed. Only when
# platform.config.json sets ci.fallbackRunner (e.g. "github") does the script
# start CI again there after MERGE_RUNNER_FALLBACK_SECONDS (240) with no job
# started. CI_RUNNER=github goes straight to GitHub.
#
# Merges take turns. The script labels the PR `merge-queue`; the PR that was
# labelled first goes first, the others wait (with --wait) or return 6. Only the
# PR at the front updates itself and runs CI, so main does not move under it
# and every PR needs one CI run. A label older than 25 minutes is ignored, so a
# thread that went away cannot block the queue.
#
# Exit codes: 0 merged (or already merged) · 1 a check failed · 2 usage or API
# error · 3 head is behind the base (merge the base in, push, wait for CI) ·
# 4 checks still running · 5 not mergeable (conflict, draft or closed) ·
# 6 waiting for another PR's turn.
set -euo pipefail
TOOLING_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$TOOLING_DIR/src/env.sh"

PR=""; WAIT=0; UPDATE=0
for a in "$@"; do
  case "$a" in
    --wait) WAIT=1 ;;
    --update) UPDATE=1 ;;
    -h|--help) sed -n '2,31p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    ''|*[!0-9]*) echo "merge-when-green: unknown argument: $a" >&2; exit 2 ;;
    *) PR="$a" ;;
  esac
done
[[ -n "$PR" ]] || { echo "usage: $0 <pr-number> [--wait] [--update]" >&2; exit 2; }

REPO="${GITHUB_REPOSITORY:-}"
if [[ -z "$REPO" ]]; then
  REPO="$(git remote get-url origin | sed -E 's#^.*github\.com[:/]##; s#\.git$##')"
fi
api() { gh api "$@"; }
say() { echo "merge-when-green: $*"; }

POLL="${MERGE_POLL_SECONDS:-20}"
WAIT_SECONDS="${MERGE_WAIT_SECONDS:-1200}"
QUEUE_LABEL="$PC_GITHUB_MERGE_QUEUE_LABEL"
QUEUE_TTL="${MERGE_QUEUE_TTL_SECONDS:-$PC_GITHUB_MERGE_QUEUE_TTL_SECONDS}"
QUEUE_DEADLINE=$(( $(date +%s) + ${MERGE_QUEUE_WAIT_SECONDS:-3600} ))
DEADLINE=0
rounds=0
asked_for=""
RUNNER="${CI_RUNNER:-$PC_CI_DEFAULT_RUNNER}"
FALLBACK_SECONDS="${MERGE_RUNNER_FALLBACK_SECONDS:-240}"
stalled_head=""; stalled_since=0; fell_back_for=""; cancelled_seen=""
queued=0

leave_queue() { [[ "$queued" == "1" ]] && api -X DELETE "repos/$REPO/issues/$PR/labels/$QUEUE_LABEL" >/dev/null 2>&1; queued=0; return 0; }
# Prints the PR number at the front of the queue (labelled first, label not stale).
queue_front() {
  local now n t age best="" best_t=""
  now="$(date +%s)"
  for n in $(api "repos/$REPO/issues?labels=$QUEUE_LABEL&state=open&per_page=50" --jq '.[] | select(.pull_request) | .number'); do
    t="$(api "repos/$REPO/issues/$n/events?per_page=100" --jq "[.[] | select(.event==\"labeled\" and .label.name==\"$QUEUE_LABEL\") | .created_at] | last // empty")" || continue
    [[ -n "$t" ]] || continue
    age=$(( now - $(date -d "$t" +%s) ))
    (( age > QUEUE_TTL )) && continue
    if [[ -z "$best" || "$t" < "$best_t" || ( "$t" == "$best_t" && "$n" -lt "$best" ) ]]; then best="$n"; best_t="$t"; fi
  done
  echo "$best"
}

while :; do
  pr="$(api "repos/$REPO/pulls/$PR")" || { say "cannot read PR $PR"; exit 2; }
  state="$(jq -r .state <<<"$pr")"; merged="$(jq -r .merged <<<"$pr")"; draft="$(jq -r .draft <<<"$pr")"
  head_ref="$(jq -r .head.ref <<<"$pr")"; head_sha="$(jq -r .head.sha <<<"$pr")"; base_ref="$(jq -r .base.ref <<<"$pr")"
  if [[ "$merged" == "true" ]]; then say "PR $PR is already merged"; exit 0; fi
  if [[ "$state" != "open" ]]; then say "PR $PR is $state"; exit 5; fi
  if [[ "$draft" == "true" ]]; then say "PR $PR is a draft"; exit 5; fi

  # 0. Take a place in the queue and wait for this PR's turn.
  if [[ "$queued" == "0" ]]; then
    api -X POST "repos/$REPO/issues/$PR/labels" -f "labels[]=$QUEUE_LABEL" >/dev/null || { say "cannot label PR $PR"; exit 2; }
    queued=1
  fi
  front="$(queue_front)"
  if [[ -n "$front" && "$front" != "$PR" ]]; then
    if [[ "$WAIT" == "1" && $(date +%s) -lt $QUEUE_DEADLINE ]]; then
      [[ "${last_front:-}" == "$front" ]] || say "waiting for PR $front to merge first"
      last_front="$front"; sleep "$POLL"; continue
    fi
    say "PR $front is merging first. Run again later (the place in the queue is kept for 25 minutes)."
    exit 6
  fi
  (( DEADLINE == 0 )) && DEADLINE=$(( $(date +%s) + WAIT_SECONDS ))

  # 1. The head must contain the current base.
  behind="$(api "repos/$REPO/compare/$base_ref...$head_sha" --jq .behind_by)" || { say "cannot compare with $base_ref"; exit 2; }
  if [[ "$behind" != "0" ]]; then
    if [[ "$UPDATE" == "1" && "$rounds" -lt 3 ]]; then
      here="$(git rev-parse --abbrev-ref HEAD)"
      if [[ "$here" != "$head_ref" || -n "$(git status --porcelain --untracked-files=no)" || "$(git rev-parse HEAD)" != "$head_sha" ]]; then
        say "head is $behind commit(s) behind $base_ref, and --update needs branch $head_ref checked out here, clean and pushed"; leave_queue; exit 3
      fi
      say "head is $behind commit(s) behind $base_ref: merging $base_ref in"
      git fetch -q origin "$base_ref"
      if ! git merge --no-edit FETCH_HEAD; then say "merge conflict with $base_ref: resolve it, push, and run again"; leave_queue; exit 5; fi
      git push -q origin "$head_ref"
      rounds=$((rounds + 1))
      say "pushed $(git rev-parse --short HEAD); CI has to pass on it"
      [[ "$WAIT" == "1" ]] || exit 4
      sleep "$POLL"; continue
    fi
    say "head $(cut -c1-7 <<<"$head_sha") is $behind commit(s) behind $base_ref. Merge $base_ref into $head_ref, push, wait for CI, run again (or pass --update)."
    leave_queue; exit 3
  fi

  # 2. Every check on this exact head must have passed.
  #    CI does not run on every push, so ask for it when this head has none.
  #    Only the newest run of each check counts, and a cancelled run is ignored
  #    when the same check has another run (a newer run cancels an older one).
  runs="$(api "repos/$REPO/commits/$head_sha/check-runs?per_page=100" --jq '[.check_runs | group_by(.name)[] | (map(select(.conclusion != "cancelled")) as $live | if ($live | length) > 0 then $live else . end) | max_by(.started_at // "")]')" || { say "cannot read checks"; exit 2; }
  total="$(jq 'length' <<<"$runs")"
  if [[ "$total" == "0" && "$asked_for" != "$head_sha" ]]; then
    if api -X POST "repos/$REPO/actions/workflows/$PC_GITHUB_CI_WORKFLOW/dispatches" -f ref="$head_ref" -f "inputs[pr]=$PR" -f "inputs[runner]=$RUNNER" >/dev/null; then
      asked_for="$head_sha"; say "asked CI to run on $(cut -c1-7 <<<"$head_sha")"
    else
      say "could not start CI on $head_ref"; leave_queue; exit 2
    fi
  fi
  pending="$(jq '[.[] | select(.status != "completed")] | length' <<<"$runs")"
  # Nothing has started on this head (no runs yet, or all still queued): the
  # runners may be off or busy. With a fallback runner configured, start CI
  # there after FALLBACK_SECONDS; without one ("none", the default), keep waiting.
  started="$(jq '[.[] | select(.status != "queued")] | length' <<<"$runs")"
  if [[ "$started" == "0" && "$fell_back_for" != "$head_sha" && -n "$PC_CI_FALLBACK_RUNNER" && "$PC_CI_FALLBACK_RUNNER" != "none" && "$RUNNER" != "$PC_CI_FALLBACK_RUNNER" ]]; then
    if [[ "$stalled_head" != "$head_sha" ]]; then stalled_head="$head_sha"; stalled_since="$(date +%s)"; fi
    if (( $(date +%s) - stalled_since >= FALLBACK_SECONDS )); then
      fell_back_for="$head_sha"
      if api -X POST "repos/$REPO/actions/workflows/$PC_GITHUB_CI_WORKFLOW/dispatches" -f ref="$head_ref" -f "inputs[pr]=$PR" -f "inputs[runner]=$PC_CI_FALLBACK_RUNNER" >/dev/null; then
        asked_for="$head_sha"; say "no CI job started in ${FALLBACK_SECONDS}s; asked for a GitHub-hosted run on $(cut -c1-7 <<<"$head_sha")"
        [[ "$WAIT" == "1" ]] && { sleep "$POLL"; continue; }
      fi
    fi
  fi
  failed="$(jq -r '[.[] | select(.status == "completed" and (.conclusion | IN("success","skipped","neutral","cancelled") | not)) | "\(.name): \(.conclusion)"] | join("; ")' <<<"$runs")"
  if [[ -n "$failed" ]]; then say "checks failed on $(cut -c1-7 <<<"$head_sha"): $failed"; leave_queue; exit 1; fi
  # A check whose only run was cancelled (e.g. a job of the stalled self-hosted run
  # after the fallback) may still get a live run: the new run creates a dependent
  # job only once its needs finish. So it fails only when nothing else is pending
  # and it is still cancelled-only one poll later.
  cancelled="$(jq -r '[.[] | select(.status == "completed" and .conclusion == "cancelled") | "\(.name): cancelled"] | join("; ")' <<<"$runs")"
  if [[ -n "$cancelled" ]]; then
    if [[ "$pending" == "0" && "$cancelled_seen" == "$head_sha:$cancelled" ]]; then
      say "checks failed on $(cut -c1-7 <<<"$head_sha"): $cancelled"; leave_queue; exit 1
    fi
    [[ "$pending" == "0" ]] && cancelled_seen="$head_sha:$cancelled"
    if [[ "$WAIT" == "1" && $(date +%s) -lt $DEADLINE ]]; then sleep "$POLL"; continue; fi
    say "checks on $(cut -c1-7 <<<"$head_sha") include a cancelled run ($cancelled). Run again when CI reports."
    exit 4
  fi
  if [[ "$total" == "0" || "$pending" != "0" ]]; then
    if [[ "$WAIT" == "1" && $(date +%s) -lt $DEADLINE ]]; then sleep "$POLL"; continue; fi
    say "checks still running on $(cut -c1-7 <<<"$head_sha") ($pending of $total pending). Run again when CI reports."
    exit 4
  fi

  # 3. Merge, pinned to the head we checked. GitHub refuses if the head moved.
  if out="$(api -X PUT "repos/$REPO/pulls/$PR/merge" -f merge_method=merge -f sha="$head_sha" 2>&1)"; then
    say "merged PR $PR at $(cut -c1-7 <<<"$head_sha") ($total checks green, up to date with $base_ref)"
    exit 0
  fi
  say "merge refused: $(jq -r '.message? // empty' <<<"$out" 2>/dev/null || echo "$out")"
  leave_queue; exit 5
done
