#!/bin/bash
# Finish a batch whose research run ended early (e.g. a usage limit) but left drafts on disk:
# review -> fix in a fresh session (brief as a file) -> check -> finish.sh. Usage: resume.sh <batch>
R="$(cd "$(dirname "$0")" && pwd)"; B=$1; WT="$R/wt/$B"
mkdir -p "$WT/.review" && cp "$R/brief.md" "$WT/.review/brief.md"
echo "reviewing (round 1)" > "$R/out/$B.status"
"$R/review.sh" "$B" >/dev/null 2>&1
n=$(sed -n '/^## Issues/,/^## /p' "$R/out/$B.review.md" | grep '^- ' | grep -viEc '^- *(none|no issues|nothing)')
echo "round 1: $n issues" >> "$R/out/$B.rounds"; cp "$R/out/$B.review.md" "$R/out/$B.review-1.md"
echo "fixing (round 1)" > "$R/out/$B.status"
{ echo "You are continuing a cccc research batch in this checkout. The previous run drafted the new device records in data/devices (every file that differs from .baseline/) but stopped before finishing. Read .review/brief.md first: it is the original brief, and all of its rules apply."
  echo; echo "A fact-checker reviewed the drafts against their cited sources. Work through every issue below: correct the record to match the source, or remove the claim if no source supports it, or, if you are confident it is right, leave it and explain why in your reply. Only edit the drafted records; never edit offers."
  echo; cat "$R/fixnote.md"
  echo; echo "--- Review ---"; sed -n '/^## Issues/,/^## Verified/p' "$R/out/$B.review.md" | sed '$d'
  echo; echo "Re-run \`deno task cli validate --source data\` when done. Reply with: ## Fixed (one line per issue), ## Kept as is (with reason), ## Open questions, and then the ## Search log section exactly as the brief describes it, listing the searches and vendor pages the drafts are based on."
} > "$R/out/$B.fix.prompt.md"
~/.claude/skills/opencode-delegate/scripts/oc-delegate --dir "$WT" --title "cccc fix: $B" --timeout 120 \
  - < "$R/out/$B.fix.prompt.md" > "$R/out/$B.fix.md" 2> "$R/out/$B.fix.log"
cp "$R/out/$B.fix.md" "$R/out/$B.fix-1.md"
[ -s "$R/out/$B.reply.md" ] || cp "$R/out/$B.fix.md" "$R/out/$B.reply.md"   # merge.ts reads the search log from the reply
git -C "$WT" checkout -- deno.lock 2>/dev/null
deno run -A --no-config --no-lock "$R/check.ts" "$WT" > "$R/out/$B.check.txt" 2>&1 && c=pass || c=FAIL
echo "ready (check $c)" > "$R/out/$B.status"
[ "$c" = pass ] && "$R/finish.sh" "$B" > "$R/out/$B.finish.log" 2>&1
