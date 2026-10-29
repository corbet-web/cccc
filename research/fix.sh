#!/bin/bash
# Send reviewer findings (plus optional extra instructions) back to the author agent's session.
# Usage: fix.sh <batch> [extra-instructions-file]
R="$(cd "$(dirname "$0")" && pwd)"; B=$1; WT="$R/wt/$B"
SES=$(grep -oE 'session ses_[A-Za-z0-9]+' "$R/out/$B.log" | tail -1 | cut -d' ' -f2)
{ echo "A fact-checker reviewed your changes against the cited sources. Work through every issue below: correct the record to match the source, or remove the claim if no source supports it, or, if you are confident it is right, leave it and explain why in your reply. Keep all rules from the original brief."
  [ -n "${2:-}" ] && { echo; cat "$2"; }
  echo; echo "--- Review ---"; sed -n '/^## Issues/,/^## Verified/p' "$R/out/$B.review.md" | sed '$d'
  echo; echo "Re-run \`deno task cli validate --source data\` when done. Reply with: ## Fixed (one line per issue), ## Kept as is (with reason), ## Open questions."
} > "$R/out/$B.fix.prompt.md"
~/.claude/skills/opencode-delegate/scripts/oc-delegate --dir "$WT" ${SES:+-s "$SES"} --title "cccc fix: $B" --timeout 90 \
  - < "$R/out/$B.fix.prompt.md" > "$R/out/$B.fix.md" 2> "$R/out/$B.fix.log"
s=$?; tail -3 "$R/out/$B.fix.log"; exit $s
