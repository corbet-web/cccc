#!/bin/bash
# Launch one opencode research agent on its own worktree of the cccc checkout.
# Usage: launch.sh <batch-name> <task-file> [timeout-minutes]   (blocks until the agent finishes)
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
HERE="$(cd "$(dirname "$0")" && pwd)"
BATCH=$1 TASK=$2 TIMEOUT=${3:-120}
WT="$HERE/wt/$BATCH" OUT="$HERE/out"
mkdir -p "$OUT" "$HERE/wt"
if [ ! -d "$WT" ]; then
  git -C "$REPO" worktree add --detach "$WT" HEAD >/dev/null || exit 1
  # Carry over every uncommitted change (merged research, schema and code) so the agent works on the current state.
  { git -C "$REPO" diff --name-only; git -C "$REPO" ls-files --others --exclude-standard; } | sort -u | while read -r f; do
    [ -f "$REPO/$f" ] && mkdir -p "$WT/$(dirname "$f")" && cp "$REPO/$f" "$WT/$f"; done
  mkdir -p "$WT/.baseline" && cp "$WT"/data/devices/*.yaml "$WT/.baseline/"
  (cd "$WT" && git status --porcelain --untracked-files=all | sed 's/^...//' | grep -v '^data/devices/' | while read -r f; do mkdir -p ".carried/$(dirname "$f")"; cp "$f" ".carried/$f"; done)
  (cd "$WT" && deno install >/dev/null 2>&1)
fi
{ cat "$HERE/brief.md"; printf '\n## Your task\n\n'; cat "$TASK"; } > "$OUT/$BATCH.prompt.md"
~/.claude/skills/opencode-delegate/scripts/oc-delegate --dir "$WT" --title "cccc research: $BATCH" \
  --timeout "$TIMEOUT" - < "$OUT/$BATCH.prompt.md" > "$OUT/$BATCH.reply.md" 2> "$OUT/$BATCH.log"
status=$?
tail -4 "$OUT/$BATCH.log"
exit $status
