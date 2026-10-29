# Research pipeline

Batch tooling that researches vendor lineups with agents and merges the results into `data/devices/`. The 2026-10-11/12 run (75 batches, `tasks/`) grew the catalogue from 116 records to its current size.

Each batch runs in its own detached worktree of this repository under `wt/`:

1. `vendor-task.sh` or `scope-task.sh` writes a task file to `tasks/`.
2. `queue.sh <batch>...` runs `pipeline.sh` for several batches, `MAX` at a time.
3. `pipeline.sh` runs the research agent (`launch.sh`, prompt = `brief.md` + task), then `post.sh`: read-only fact-check reviewers (`review.sh`, `review-prompt.md`), findings back to the author (`fix.sh`, `fixnote.md`) and the rule check `check.ts`.
4. `finish.sh` merges with `merge.ts`, which normalizes YAML (`style.ts`), keeps offers unchanged and appends the agent's search log to `data/search-log.yaml`. Records with open findings go through `verify-merge.sh`; held-back drafts get a follow-up `<batch>-fix` batch via `held.sh`.

`status.sh` and `assess.sh` summarize batches, `resume.sh` finishes a run that stopped early, `autofinish.sh` finishes batches left ready. `audit/audit.ts` lists duplicate candidates, naming inconsistencies and gaps.

Agents run through the local `oc-delegate` helper from the opencode-delegate Claude skill (`~/.claude/skills/opencode-delegate`). Deno is required. `brief.md` and `merge.ts` (`RESEARCH_DATE`) carry the run date; update both before a new run.

`wt/` and `out/` (prompts, replies, reviews and logs per batch) are local run state and not committed.
