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

The panel is ccht's `AssistantPanel` (`@corbet-labs/ccht` 0.3.0, released package, nothing
vendored). It runs the ccht browser agent in the page, renders the conversation, the
provider settings and the "via <provider> · <model>" line under each answer. C4 supplies
the providers (`providers.ts`), the tools and instructions (`tools.ts`), the view context,
the door prompt, the MCP address and its copy (`src/strings.ts`, namespace `chat`).
Markdown uses marked and DOMPurify in the panel's `messageBody` snippet. There is no
automatic fallback between providers and no paid execution. The panel no longer loads
ccht's Wasm.

Providers, in order, with Pollinations as the default:

1. Pollinations (keyless, free)
2. Built-in browser model (shown only when available; download only on explicit click)
3. The visitor's own OpenRouter account (OAuth PKCE, key kept in this browser under
   `cccc.chat.openrouter.v1`, verifier under `cccc.chat.pkce.v1`; free `:free`
   tool-capable models by default, billed models only after an explicit opt-in)
4. The same-origin relay `/api/ai` only while `/api/ai/models` reports
   `inference_available: true` (false in production by owner decision: no shared
   keys), wrapped with `openAiStream` as a `ModelProvider`. The page asks when the chat
   loads and each time the panel opens.

One `createChatProviders()` set serves the chat and the header's accounts button
(`createAccounts([openrouter])`, `AccountsButton` and `AccountsPanel`). Connecting and
disconnecting OpenRouter therefore lives only in the Accounts panel; the chat settings
list the connected providers. The accounts button finishes the OpenRouter redirect on page
load (`completeRedirects`) and opens the panel with the result. The chosen provider and
model are remembered under `cccc.chat.provider.v1`, the key the previous chat used.

The tools are built when the agent asks for them (`chatToolSource`), so each turn reads
the current view, prices and filters. Waiting for the index is bounded at 20 seconds; a
page whose index never loads ends the turn with `tools_unavailable` rather than hanging.

On `rate_limited` from Pollinations the panel suggests the other providers in Settings.
WebLLM is not shipped.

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

The chat uses the shared `historySafe` price projection for every tool
return, including nested prices in device records and contribution previews.
It excludes display-denied quotes, quotes without history permission, and quotes
with any source-policy expiry, including future expiry. This prevents storing
restricted quotes in model context or tool activity.
The page may still display current quotes under their transient source policy.
Original source records and observations are never mutated by this projection.

The conversation lives in memory in the panel and ends with the page. `AssistantPanel`
has no way to restore earlier turns (it exposes `onEvent` to observe events, but nothing
to load them back), so keeping history across reloads would mean re-implementing ccht's
conversation handling; that is deliberately not done. Follow-up history uses
`historyFromTurns` over the completed turns; cancellation aborts the browser request and
ends the turn as cancelled; a failed delivery is never replayed automatically. Earlier
transcripts stored under `cccc.chat.v1` by the previous chat are no longer read.

Library source and notices: [ccht](https://git.corbet.ch/corbet-foss/ccht),
[published package](https://www.npmjs.com/package/@corbet-labs/ccht/v/0.3.0).
ccht is LGPL-3.0-only WITH LGPL-3.0-linking-exception and is used unmodified.
Deno cannot run the TypeScript the npm package ships, so `deno.json` maps the entry
points to the identical JSR release for tests; the Vite build resolves the npm package.
