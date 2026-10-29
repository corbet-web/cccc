#!/bin/bash
# One line per batch: pipeline status and device files the agent added or changed (vs. its .baseline).
R="$(cd "$(dirname "$0")" && pwd)"
for d in "$R"/wt/*/; do [ -d "$d" ] || continue; B=$(basename "$d"); n=0
  for f in "$d"data/devices/*.yaml; do cmp -s "$f" "$d.baseline/$(basename "$f")" || n=$((n+1)); done
  printf '%-16s %-22s %3s files  %s\n' "$B" "$(cat "$R/out/$B.status" 2>/dev/null || echo queued)" "$n" "$(grep -oE '(free|go): [^ ]+ \(attempt [0-9/]+\)' "$R/out/$B.log" 2>/dev/null | tail -1)"
done
