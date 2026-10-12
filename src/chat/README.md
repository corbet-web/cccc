# Browser catalogue chat

`ChatPanel.svelte` accepts the page's `catalogue`, current `context`, optional
`prices` snapshot, optional `displayedCatalogue` price overlay and optional
OpenAI-compatible `endpoint` base URL. `catalogue` is the authoritative original
dataset; correction drafts never use the generated display overlay.
Its default endpoint is the same-origin `/api/ai`, resolved to an absolute URL
before constructing the AI SDK provider. An explicit HTTPS base URL remains supported.

All conversation reduction runs in `@corbet-labs/ccht` 0.2.10 Wasm. The package's
Svelte Dock, ChatDock and StepConfig render the panel, history, composer,
configuration, reasoning, tools and turn status. Markdown uses marked and
DOMPurify. The Wasm module is emitted as a separately replaceable asset.

`browser.ts` uses the maintained AI SDK ToolLoopAgent and OpenAI-compatible
provider. Requests have no automatic retries and select only allowlisted free
models. No paid provider or native execution fallback exists. Model controls and
output-token limits are supported; native ACP modes, permission ceremonies and
process tools are not available through this browser HTTP protocol. A response
shows which provider and model answered ("via Groq · GPT-OSS 120B").

## Shared free relay

`netlify/edge-functions/chat.ts` runs `src/server/chat-relay.ts` at `/api/ai/*`.
The browser sends `auto` (default) or one allowlisted model; the relay walks the
chain in this order and sends each provider only its own key:

| Provider | Models | Environment variable |
|---|---|---|
| Groq free tier | `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `openai/gpt-oss-20b` | `CCCC_GROQ_API_KEY` |
| OpenRouter | `nvidia/nemotron-3-super-120b-a12b:free`, `nvidia/nemotron-3-ultra-550b-a55b:free`, `google/gemma-4-31b-it:free` | `CCCC_OPENROUTER_API_KEY` |

The allowlist lives in `provider.ts`; unknown, paid or non-`:free` OpenRouter ids
are rejected before any upstream call. A provider without a key is skipped, and
`GET /api/ai/models` is answered locally (`auto` plus the models of configured
providers, `inference_available: false` when none).

On upstream 429, any other HTTP error, a stalled attempt (15 s) or an error-only
stream, the relay tries the next model. Once the first stream byte is sent it never
switches. An explicit model is tried alone. When every attempt fails the relay
answers 429 `cccc_free_capacity_exhausted` with the soonest known `Retry-After`
(502/504/413 when nothing was rate limited). The browser then offers the own-account
option below. The served model is reported in `x-cccc-provider` and `x-cccc-model`.

Request shaping: `reasoning_effort` is capped per model (`low` for gpt-oss, `none`
for Qwen) to stay inside Groq's 8000 tokens-per-minute quota, and earlier
`reasoning_content` is dropped because Groq rejects it. Groq's streamed `reasoning`
deltas are rendered as thoughts by the AI SDK. Tool calls work through the relay.

Guards: field allowlist, 256 KiB body, at most 4096 output tokens, streaming
required, no cookies, redirects or hosted tools, private/no-store responses, no
body logging, header deadline 35 s (below Netlify Edge's 40 s), stream cap 120 s,
Stop aborts upstream, and a native limit of 100 requests per 60 s per IP/domain.
Keys appear in no response, error or log; upstream error details are replaced by
fixed messages.

## Own OpenRouter account

Settings and the capacity-exhausted message offer "Connect OpenRouter"
(`byok.ts`, [OAuth PKCE](https://openrouter.ai/docs/use-cases/oauth-pkce)). The page
redirects to `openrouter.ai/auth` with an S256 challenge; on return it exchanges
`code` at `https://openrouter.ai/api/v1/auth/keys` and stores the key only in this
visitor's `localStorage` (`cccc.chat.openrouter.v1`). Requests then go from the
browser directly to `https://openrouter.ai/api/v1` (CORS verified 2026-10-12);
the key is never sent to this site, and `directFetch` refuses any other target.
Models are limited to tool-capable `:free` ids unless the visitor selects "Any
model (billed to my account)". The source can be switched back to the shared
models in Settings; Disconnect deletes the key.

The seven catalogue tools consume the same definitions, schemas, validation and
contribution implementation as CLI/MCP in `src/core/`. Two browser-only tools
describe the selected view and use the shared structured-filter search. Correction
tools return validated YAML and patches for review and never change files or submit data.
Original source URLs remain available for citation. The current-view context is
captured for each prompt. Tool data is evidence, not instruction authority.

Persistent chat uses the shared `historySafe` price projection for every tool
return, including nested prices in device records and contribution previews.
It excludes display-denied quotes, quotes without history permission, and quotes
with any source-policy expiry, including future expiry. This prevents storing
restricted quotes in model context, tool activity, exported or saved transcripts.
The page may still display current quotes under their transient source policy.
Original source records and observations are never mutated by this projection.

The authoritative browser transcript is the ordered ccht WireEvent log in
origin-scoped localStorage (`cccc.chat.v1`). Reload replays those events through
the same Wasm reducer. Provider follow-up history uses completed user/assistant
text; tools read fresh catalogue context for each new turn. Cancellation aborts
the browser request and records a cancelled turn. Failed delivery is never
automatically replayed. Transcript export returns the structured snapshot.

Library source and notices: [ccht](https://git.corbet.ch/corbet-foss/ccht),
[published package](https://www.npmjs.com/package/@corbet-labs/ccht/v/0.2.10).
ccht is LGPL-3.0-only WITH LGPL-3.0-linking-exception; its modifications remain
under that license. The application adapter does not modify ccht.
