#!/bin/bash
# Fact-check one batch with read-only reviewer agents. Usage: review.sh <batch>
# More than 60 changed records are reviewed in chunks of 45, three reviewers at a time; their findings are
# combined into out/<batch>.review.md. A chunk whose reviewer fails is listed under Issues, so it is never merged unchecked.
R="$(cd "$(dirname "$0")" && pwd)"; B=$1; WT="$R/wt/$B"
mkdir -p "$WT/.review"; rm -f "$WT/.review"/chunk-* "$WT/.review"/changes*.patch "$R/out/$B.review-"[a-z][a-z].*
(cd "$WT" && for f in data/devices/*.yaml; do n=${f##*/}; [ -f ".baseline/$n" ] && cmp -s "$f" ".baseline/$n" && continue; echo "$n"; done) > "$WT/.review/changed.txt"
if [ "$(wc -l < "$WT/.review/changed.txt")" -gt 60 ]; then split -l 45 "$WT/.review/changed.txt" "$WT/.review/chunk-"
else cp "$WT/.review/changed.txt" "$WT/.review/chunk-aa"; fi
chunk(){ k=$1 patch=".review/changes-$1.patch"
  while read -r n; do
    if [ -f "$WT/.baseline/$n" ]; then git -C "$WT" diff --no-index --no-color ".baseline/$n" "data/devices/$n"
    else git -C "$WT" diff --no-index --no-color /dev/null "data/devices/$n"; fi
  done < "$WT/.review/chunk-$k" > "$WT/$patch"
  sed -e "s#PATCHFILE#$patch#" -e "s#TODAY#$(date +%F)#" "$R/review-prompt.md" > "$R/out/$B.review-$k.prompt.md"
  ~/.claude/skills/opencode-delegate/scripts/oc-delegate --dir "$WT" --readonly --title "cccc review: $B $k" --timeout 90 \
    - < "$R/out/$B.review-$k.prompt.md" > "$R/out/$B.review-$k.md" 2> "$R/out/$B.review-$k.log"
}
n=0
for c in "$WT/.review"/chunk-*; do chunk "${c##*-}" & n=$((n+1)); [ $((n % 3)) -eq 0 ] && wait; done; wait
section(){ sed -n "/^## $1/,/^## /p" "$2" | grep '^- '; }
{ echo "## Issues"
  for c in "$WT/.review"/chunk-*; do k=${c##*-} f="$R/out/$B.review-$k.md"
    if grep -q '^## Issues' "$f" 2>/dev/null; then section Issues "$f" | grep -viE '^- *(none|no issues|nothing)'
    else sed 's/\.yaml$//' "$c" | while read -r id; do echo "- $id · all · unchecked · reviewer run failed (chunk $k); not verified"; done; fi
  done
  echo "## Verified"; for f in "$R/out/$B.review-"[a-z][a-z].md; do section Verified "$f"; done
  echo "## Unchecked"; for f in "$R/out/$B.review-"[a-z][a-z].md; do section Unchecked "$f"; done
} > "$R/out/$B.review.md"
cat "$R/out/$B.review-"[a-z][a-z].log > "$R/out/$B.review.log" 2>/dev/null
grep -c '' "$WT/.review/changed.txt" | sed 's/$/ records reviewed/'
