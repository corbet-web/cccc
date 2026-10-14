# Browser catalogue chat

`ChatPanel.svelte` accepts the page's `loadCatalogue`, current `context`, optional
`prices` snapshot, optional `displayedCatalogue` price overlay and optional
`endpoint` base URL for the same-origin relay. The catalogue is the compact index
as a dataset (`indexDataset`), exactly what `/mcp` serves tools from: `entries`
carries the index facets for structured filters and `loadDevice` fetches one
complete record from `/api/v1/devices/` for `get_device`, `compare_devices`, the
selected records, the matched modes of `catalogue_filter` and the original behind a
correction draft. The 8 MB full snapshot is never loaded. Correction drafts never
use the generated display overlay.
Its default endpoint is the same-origin `/api/ai`, resolved to an absolute URL
before use. An explicit HTTPS base URL remains supported.

All conversation reduction runs in `@corbet-labs/ccht` 0.2.10 Wasm. The package's
Svelte Dock and ChatDock render the panel, history, composer, reasoning, tools
and turn status; the provider picker is vendored from ccht 0.3.0
(`src/vendor/ccht`, see `VENDOR.md`). Markdown uses marked and DOMPurify. The
Wasm module is emitted as a separately replaceable asset.

`browser.ts` runs the vendored ccht browser agent (`createBrowserAgent` plus
`agent.turn()`), which yields ccht `WireEvent`s directly. There is no automatic
fallback between providers and no paid execution. A response shows which
provider and model answered ("via Pollinations · GPT-OSS 20B", from
`ccht/served` and `ccht/token_usage`).

Providers, in order, with Pollinations as the default:

1. Pollinations (keyless, free)
2. Built-in browser model (shown only when available; download only on explicit click)
3. The visitor's own OpenRouter account (OAuth PKCE, key kept in this browser under
   `cccc.chat.openrouter.v1`; free `:free` tool-capable models by default, billed
   models only after an explicit opt-in)
4. The same-origin relay `/api/ai` only while `/api/ai/models` reports
   `inference_available: true` (false in production by owner decision: no shared
   keys), wrapped with `openAiStream` as a `ModelProvider`

On `rate_limited` from Pollinations the panel offers the other providers in
Settings. WebLLM is vendored but not listed (see `VENDOR.md`).

## Shared free relay

`netlify/edge-functions/chat.ts` runs `src/server/chat-relay.ts` at `/api/ai/*`.
The relay walks its Groq/OpenRouter chain and sends each provider only its own key;
see the chain, allowlist and guards in `src/server/chat-relay.ts` and the model
list in `provider.ts`. `GET /api/ai/models` answers locally
(`inference_available: false` when no provider has a key). When every attempt
fails the relay answers 429 `cccc_free_capacity_exhausted`. The served model is
reported in `x-cccc-provider` and `x-cccc-model`.

## Door openers and MCP

The panel always shows "Ask your own assistant" links (ChatGPT, Claude,
Perplexity, copy prompt) built with `assistantLinks(prompt)`; the prompt covers
the visitor's current view and links `https://c4.corbet.ch/llms.txt`. A
disclosure shows the `mcpConnector('https://c4.corbet.ch/mcp', 'cccc')`
connector with a copy button.

The seven catalogue tools consume the same definitions, schemas, validation and
contribution implementation as CLI/MCP in `src/core/`. Two browser-only tools
describe the selected view and use the shared structured-filter search. Correction
tools return validated YAML and patches for review and never change files or submit data.
Original source URLs remain available for citation. The current-view context is
passed as agent `context` for each prompt. Tool data is evidence, not instruction authority.

Persistent chat uses the shared `historySafe` price projection for every tool
return, including nested prices in device records and contribution previews.
It excludes display-denied quotes, quotes without history permission, and quotes
with any source-policy expiry, including future expiry. This prevents storing
restricted quotes in model context, tool activity, exported or saved transcripts.
The page may still display current quotes under their transient source policy.
Original source records and observations are never mutated by this projection.

The authoritative browser transcript is the ordered ccht WireEvent log in
origin-scoped localStorage (`cccc.chat.v1`). Reload replays those events through
the same Wasm reducer. Follow-up history uses `historyFromTurns` over completed
turns; tools read fresh catalogue context for each new turn. Cancellation aborts
the browser request and records a cancelled turn. Failed delivery is never
automatically replayed. Transcript export returns the structured snapshot.

Library source and notices: [ccht](https://git.corbet.ch/corbet-foss/ccht),
[published package](https://www.npmjs.com/package/@corbet-labs/ccht/v/0.2.10).
ccht is LGPL-3.0-only WITH LGPL-3.0-linking-exception; its modifications remain
under that license. The vendored browser-agent modules are unchanged except for
the type-import source (see `src/vendor/ccht/VENDOR.md`).
