#!/bin/bash
# Hand a batch's held-back drafts and their findings to a fresh agent, then run the normal pipeline.
# Usage: held.sh <batch>   -> new batch "<batch>-fix"
R="$(cd "$(dirname "$0")" && pwd)"; B=$1; N="$B-fix"; REPO="$(cd "$R/.." && pwd)"; WT="$R/wt/$N"
held=$(cat "$R/out/$B.held"); [ -z "$held" ] && { echo "nothing held for $B"; exit 0; }
git -C "$REPO" worktree add --detach "$WT" HEAD >/dev/null || exit 1
{ git -C "$REPO" diff --name-only; git -C "$REPO" ls-files --others --exclude-standard; } | sort -u | while read -r f; do
  [ -f "$REPO/$f" ] && mkdir -p "$WT/$(dirname "$f")" && cp "$REPO/$f" "$WT/$f"; done
mkdir -p "$WT/.baseline" && cp "$WT"/data/devices/*.yaml "$WT/.baseline/"
  (cd "$WT" && git status --porcelain --untracked-files=all | sed 's/^...//' | grep -v '^data/devices/' | while read -r f; do mkdir -p ".carried/$(dirname "$f")"; cp "$f" ".carried/$f"; done)
(cd "$WT" && deno install >/dev/null 2>&1)
for id in $(echo "$held" | tr ',' ' '); do cp "$R/wt/$B/data/devices/$id.yaml" "$WT/data/devices/"; done
{ echo "Finish records that a fact-checker held back. Keep each record's existing \"research_group\" and origin."
  echo
  echo "These drafts are in data/devices/ (some are new, some are edited versions of accepted records): $(echo "$held" | sed 's/,/, /g')."
  echo "Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep \"input_interfaces\" and per-mode \"input\" correct. Don't touch any other file."
  echo
  echo "Fact-checker findings (\"same issue in\" means the same problem appears in those records too):"
  cat "$R/out/$B.held.md"
} > "$R/tasks/$N.md"
"$R/pipeline.sh" "$N"
