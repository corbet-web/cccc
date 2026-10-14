# Changelog

## Unreleased

- Upgrade `@corbet-labs/ccht` to 0.3.2. The chat now keeps up to 20 conversations in this browser (`c4.chat`, 1 MB), restores the latest one after a reload and has an Export button (JSON). A persist filter keeps price quotes without history permission, without display permission or with any expiry out of the saved history and the export (their tool output is replaced by a notice). The chat settings no longer repeat account sign-in (`accountControls` off; the Accounts button stays the only place) and every chat label comes from `src/strings.ts`. The unused transcript key `cccc.chat.v1` is removed from the browser once on load. `deno task check` tolerates one type error that ccht 0.3.2 ships in `history.ts` (see `scripts/svelte-check.ts`).
- Use the released `@corbet-labs/ccht` 0.3.0 instead of a vendored copy. The chat is ccht's `AssistantPanel`; OpenRouter sign-in moves to a separate Accounts button in the header (`AccountsButton`, `AccountsPanel`), existing sign-ins and the chosen provider carry over. The conversation is kept in memory only: the old per-browser transcript history and the transcript export are gone. The page viewport now declares `viewport-fit=cover` and the chat opens as a full-screen sheet on phones.
- Add static price indicators (`prices/indicators.yaml`) so every device shows at least one honest price signal: manufacturer list price, dated Internet Archive price, dealer quote, or an explicit unknown with its reason. `deno task collect-indicators` builds the file with the strict model matcher, polite crawling and the Wayback CDX API. The price column ranks live > list > stale live > archived > quote; the price type filter gains `list` and `archived`; the Offers tab, CSV/SQLite exports and the chat's `get_prices` carry the sources.
- Replace the blocked OpenCode Free transport with a relay over free Groq and OpenRouter models (`CCCC_GROQ_API_KEY`, `CCCC_OPENROUTER_API_KEY`) and an optional own-account OpenRouter sign-in (OAuth PKCE, direct from the browser).
- Redesign the website on the corbet.ch foss/v1 design tokens (vendored): mono identity, quieter unknowns, compact market control, phone cards without empty fields.
- Add the `evidence` sort (documented, partial, lead; then peak 4K capture) and make it the default for the website, CLI and MCP.

- Stop embedding the dataset in the prerendered page (8.9 MB, 927 KB gzip). The website fetches the manifest, then an immutable compact index (`/api/v1/index/<sha256>.json`, 140 KB gzip); detail and comparison views fetch `/api/v1/devices/<dataset-hash-prefix>/<id>.json`, and the chat loads the full snapshot when it opens.
- Website search now covers brand, model, category, origin, chipset names, aliases, host OS, inputs and capture formats instead of every character of the record. The CLI and MCP still search the full records.

## 0.3.0

- Move the CLI, MCP server and build to TypeScript/Deno; publish `@corbet-labs/cccc` on JSR with the `cccc` command.
- Share validation, queries, contribution drafts and AI tool definitions between the browser, CLI and MCP.
- Preserve all catalogue records and historical offers; verify immutable remote snapshots before use.
- Bundle portable query/contribution skills and exclude restricted or expiring prices from persistent chat history.
- Remove the Python package and duplicate validator. Price hosting and OpenCode browser transport remain pending; CI/CD is unchanged.

## 0.2.0

- Package the Python CLI with stdio MCP, catalogue provenance, contribution drafts and bundled query/contribution skills.
- Add a separate price-observation store and API contract, including availability, affiliate links and source-specific publication permissions.
- Add browser ccht integration, local history and catalogue tools. OpenCode Free transport remains pending because the upstream endpoint blocks direct browser requests.
- Compact the catalogue interface and improve narrow-screen controls. Production price storage and merchant collectors remain unconfigured.

## 0.1.0

- Introduce the Git YAML catalogue, Svelte explorer, comparison filters and Python CLI.
- Publish validated JSON, CSV and SQLite exports with immutable snapshots.
