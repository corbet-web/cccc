#!/bin/bash
# Full pipeline for one batch: research -> review -> fix -> check -> merge (finish.sh). Usage: pipeline.sh <batch> [timeout-min]
R="$(cd "$(dirname "$0")" && pwd)"; B=$1
echo "researching" > "$R/out/$B.status"
if ! "$R/launch.sh" "$B" "$R/tasks/$B.md" "${2:-120}" >/dev/null 2>&1; then echo "research FAILED" > "$R/out/$B.status"; exit 1; fi
"$R/post.sh" "$B"
if grep -q 'check pass' "$R/out/$B.status"; then "$R/finish.sh" "$B" > "$R/out/$B.finish.log" 2>&1; fi
