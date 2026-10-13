# Vendored ccht browser agent

Source: https://git.corbet.ch/corbet-foss/ccht
Commit: 6b8aca3 (agent.ts; other files unchanged since fb0c578)
License: LGPL-3.0-only WITH LGPL-3.0-linking-exception

Copied from `web/src/` (same relative layout): `agent/`, `providers/`,
`tools/`, `handoff.ts`, `components/ProviderPicker.svelte`. `*.test.ts` and
`testing.ts` were skipped. `signals.ts` and `sse.ts` were also copied: the
vendored `agent/` and `tools/mcp.ts` import them at runtime and they are part
of the same browser-agent modules.

Only change in the copies: the type imports `from '../../index.js'` in
`agent/agent.ts` and `agent/prompt.ts` now read
`from '@corbet-labs/ccht'` (the installed 0.2.10 Wasm package, which already
provides those types). Nothing else was changed.

WebLLM is vendored but not wired into the chat provider list: its loader
imports `@mlc-ai/web-llm` dynamically and that package is an optional
dependency only so the typecheck resolves (`svelte-check` covers every file
under `src/`). The loader is never imported by chat code, so the library is
never fetched or downloaded. Local-model chat therefore stays out until there
is a reason to ship the ~1-4 GB download path.

Replace with npm `@corbet-labs/ccht` 0.3.0 once published.
