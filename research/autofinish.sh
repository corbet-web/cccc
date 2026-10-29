#!/bin/bash
# Daemon: finish any batch left at "ready (check pass)" for 2+ minutes without a finish log; exit when idle.
R="$(cd "$(dirname "$0")" && pwd)"; cd "$R"; idle=0
while [ $idle -lt 20 ]; do
  now=$(date +%s)
  for s in out/*.status; do b=$(basename "$s" .status)
    if [ "$(cat "$s")" = "ready (check pass)" ] && [ ! -f "out/$b.finish.log" ] && [ $((now - $(stat -f %m "$s"))) -gt 120 ]; then
      echo "$(date '+%H:%M') finishing $b" >> out/autofinish.log; nohup ./finish.sh "$b" > "out/$b.finish.log" 2>&1 < /dev/null &
    fi
  done
  if pgrep -f 'queue.sh|pipeline.sh|finish.sh|held.sh' >/dev/null; then idle=0; else idle=$((idle+1)); fi
  sleep 30
done
echo "$(date '+%H:%M') idle, exiting" >> out/autofinish.log
