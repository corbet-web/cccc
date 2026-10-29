#!/bin/bash
# Final verification review, then merge only records without findings; flagged ones are held back.
# Usage: verify-merge.sh <batch>     Held ids and their findings go to out/<batch>.held / out/<batch>.held.md
R="$(cd "$(dirname "$0")" && pwd)"; B=$1
echo "verifying" > "$R/out/$B.status"
"$R/review.sh" "$B" >/dev/null 2>&1
cp "$R/out/$B.review.md" "$R/out/$B.review-final.md"
sed -n '/^## Issues/,/^## Verified/p' "$R/out/$B.review-final.md" | grep '^- ' | grep -viE '^- *(none|no issues|nothing)' > "$R/out/$B.held.md"
held=$(grep -oE "\b[a-z0-9]+(-[a-z0-9]+)+\b" "$R/out/$B.held.md" | while read -r id; do [ -f "$R/wt/$B/data/devices/$id.yaml" ] && echo "$id"; done | sort -u | paste -sd, -)
echo "$held" > "$R/out/$B.held"
echo "final review: $(wc -l < "$R/out/$B.held.md" | tr -d ' ') issues; held back: ${held:-none}" >> "$R/out/$B.rounds"
cd "$R" && deno run -A --no-config --no-lock merge.ts "$B" --exclude="$held" 2>&1 | grep -E '^(Merged|Appended|Skipped|Refused|Not merged|Offers)|ERROR'
echo "merged (held: $(echo "$held" | tr ',' '\n' | grep -c .))" > "$R/out/$B.status"
