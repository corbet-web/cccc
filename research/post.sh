#!/bin/bash
# After an author run: fact-check review, send findings back to the author, then rule-check.
# A first review with many findings gets a second review/fix round. Usage: post.sh <batch>
R="$(cd "$(dirname "$0")" && pwd)"; B=$1
issues(){ sed -n '/^## Issues/,/^## /p' "$R/out/$B.review.md" | grep '^- ' | grep -viEc '^- *(none|no issues|nothing)'; }
for round in 1 2; do
  echo "reviewing (round $round)" > "$R/out/$B.status"
  "$R/review.sh" "$B" >/dev/null 2>&1
  n=$(issues); echo "round $round: $n issues" >> "$R/out/$B.rounds"
  cp "$R/out/$B.review.md" "$R/out/$B.review-$round.md"
  [ "$n" -eq 0 ] && break
  echo "fixing (round $round)" > "$R/out/$B.status"
  "$R/fix.sh" "$B" "$R/fixnote.md" >/dev/null 2>&1
  cp "$R/out/$B.fix.md" "$R/out/$B.fix-$round.md" 2>/dev/null
  [ "$n" -le 8 ] && break
done
git -C "$R/wt/$B" checkout -- deno.lock 2>/dev/null   # agents' deno runs can touch the lockfile
deno run -A --no-config --no-lock "$R/check.ts" "$R/wt/$B" > "$R/out/$B.check.txt" 2>&1 && c=pass || c=FAIL
echo "ready (check $c)" > "$R/out/$B.status"
