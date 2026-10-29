#!/bin/bash
# Compact pre-merge summary for one batch. Usage: assess.sh <batch>
R="$(cd "$(dirname "$0")" && pwd)"; B=$1; W="$R/wt/$B"
echo "== $B: $(cat "$R/out/$B.status")"; tr '\n' ' ' < "$R/out/$B.rounds" 2>/dev/null; echo
grep -E '^(added|modified)|ERROR|validator|offers changed' "$R/out/$B.check.txt" | cut -c1-150
last=$(ls "$R/out/$B".review-*.md 2>/dev/null | tail -1)
[ -n "$last" ] && sed -n '/^## Issues/,/^## Verified/p' "$last" | grep '^- ' | cut -c1-140 | head -4
for f in "$W"/data/devices/*.yaml; do b=$(basename "$f"); [ -f "$W/.baseline/$b" ] || continue; cmp -s "$f" "$W/.baseline/$b" && continue
  n=$(diff "$W/.baseline/$b" "$f" | grep -E '^[<>]' | grep -vcE 'input_interfaces|"input":|^> +- "(hdmi|sdi|displayport|dvi|vga|analog|ip)"$')
  [ "$n" -gt 0 ] && echo "   other edits in existing $b: $n lines"; done | head -8
