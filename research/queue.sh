#!/bin/bash
# Run pipelines for several batches, at most $MAX at a time (bash 3.2 compatible). Usage: MAX=3 queue.sh <batch>...
R="$(cd "$(dirname "$0")" && pwd)"; MAX=${MAX:-3}
for B in "$@"; do
  while [ "$(jobs -rp | wc -l)" -ge "$MAX" ]; do sleep 20; done
  "$R/pipeline.sh" "$B" & sleep 30
done
wait
for B in "$@"; do echo "$B: $(cat "$R/out/$B.status")"; done
