# Browser catalogue chat

`ChatPanel.svelte` accepts the page's `catalogue`, current `context`, optional
`prices` snapshot and optional OpenAI-compatible `endpoint` base URL.
Its default endpoint is `https://opencode.ai/zen/v1`.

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

The direct OpenCode endpoint answered an anonymous Free streaming request on
2026-10-11, but did not return CORS headers and rejected the browser preflight.
A standard cross-origin browser therefore cannot currently use that direct
endpoint. The UI reports this limitation. An alternative endpoint must be an
explicit product configuration; this component neither creates nor deploys one.

Read-only tools reuse the page's exact mode/offer matcher and inspect full
records, dated offers, price observations and selected devices. Correction
tools return proposals for human review and never change files or submit data.
Original source URLs remain available for citation. The current-view context is
captured for each prompt. Tool data is evidence, not instruction authority.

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
