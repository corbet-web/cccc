#!/bin/bash
# Merge a reviewed batch: few open findings -> merge directly; otherwise verify, merge clean records
# and hand held-back ones to one fix batch (never for a batch that is itself a fix batch).
# Usage: finish.sh <batch>
R="$(cd "$(dirname "$0")" && pwd)"; B=$1
last=$(tail -1 "$R/out/$B.rounds" 2>/dev/null | grep -oE '[0-9]+ issues' | grep -oE '[0-9]+'); last=${last:-0}
if [ "$last" -le 3 ] || [[ "$B" == *-fix ]]; then
  cd "$R" && deno run -A --no-config --no-lock merge.ts "$B" 2>&1 | grep -E '^(Merged|Appended|Skipped|Refused|Not merged|Offers)|ERROR'
  echo "merged (direct)" > "$R/out/$B.status"
else
  "$R/verify-merge.sh" "$B"
  [ -s "$R/out/$B.held" ] && [ -n "$(cat "$R/out/$B.held")" ] && "$R/held.sh" "$B" >/dev/null 2>&1 &
fi
