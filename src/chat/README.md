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
provider. Requests contain no provider credentials, have no automatic retries,
and select only the documented free chat-completion models that the endpoint
actually lists. No paid provider or native execution fallback exists.
Model controls and output-token limits are supported; native ACP modes,
permission ceremonies, subscription login and process tools are not available
through this browser HTTP protocol.

An earlier bounded anonymous request on 2026-10-11 succeeded, but that historical
result did not establish permission to use Free inference from a website. The
latest direct and deployed website attempts return HTTP 403 `FreeTierError`:
OpenCode's free tier can only be used from within OpenCode. Model discovery
succeeding is not evidence that inference is permitted. Direct browser CORS is
also blocked; an HTTP relay cannot remove the provider's usage restriction.

The Netlify Edge adapter in `netlify/edge-functions/chat.ts` uses the reusable
Web API handler `src/server/chat-relay.ts`. Its default `GET /api/ai/models`
returns an empty list, `inference_available: false` and a safe restriction reason;
`POST /api/ai/chat/completions` returns a specific safe 403 locally. Neither route
contacts OpenCode while anonymous inference is known to be restricted. The
browser disables sending and displays the restriction. No other provider,
credentials, paid fallback or spoofed OpenCode client is selected.

Fixture tests explicitly opt in to inference to validate the reusable transport.
If a future permitted channel is explicitly configured, both browser and relay
enforce the same Free model allowlist. The relay strips credentials and
cookies, refuses alternate upstreams, hosted tools and redirects, limits input to
256 KiB and output to 4096 tokens, and requires streaming. Model discovery exposes
only allowed model IDs when enabled. Responses are private/no-store; no bodies are logged and
no transcript, account secret, database or tool execution exists on the server.
Headers must arrive within 35 seconds (below Netlify Edge's 40-second deadline);
streams are capped at 120 seconds after headers. Stop aborts the upstream request.
Provider HTTP errors keep their status and Retry-After without exposing raw error
details. The Netlify entry declares its route and a native limit of 100 requests
per 60 seconds per IP/domain. Native enforcement can lag up to 10 seconds; this
is not a global monthly cap. No automatic retry or paid fallback exists. Deployment is a separate step;
an ordinary static preview needs a local relay fixture to test chat.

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
