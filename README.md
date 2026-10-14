# cccc — Capture Card Comparison Catalogue

A public, sourced catalogue of video capture hardware: HDMI, SDI, DisplayPort, DVI and analog capture cards and recorders, OEM platforms, encoders, decoders and related video I/O hardware. Compare capture modes, passthrough, encoding, HDR, HDCP evidence, chipset claims and dated seller offers.

[Explore the catalogue](https://c4.corbet.ch) · [Canonical repository](https://git.corbet.ch/corbet-web/cccc) · [Contribute on GitLab](https://gitlab.com/corbet-web/cccc)

The initial research contains 116 records, including finished devices, OEM/reference platforms, partial entries, possible aliases and historical products. Specifications are attributed claims. Hardware compatibility and current stock have not been independently measured.

## Explore

All filtering, sorting and comparison run in your browser. Capture resolution, frame rate, format, output path, bit depth and HDR must match **one mode**. Local H.264/H.265 recording is separate from encoded USB or network output. Unknown specifications remain visible when requested.

Every device shows at least one price signal: a live seller price, the manufacturer's list price, a dated archived price, a dealer-quote note, or an explicit unknown with the reason. Archived prices are historical. Choose a native currency for price budgets or sorting. Currency, price type and budget must match **one offer**; shipping, tax, variants and observation dates remain attached. Open a row for complete evidence, or compare up to four records. Filters and selections are shareable in the URL. JSON, CSV and SQLite downloads preserve the full research.

Website search covers brand, model, category, origin, chipset names, aliases, host OS, inputs and capture formats; the CLI and MCP search the full records, including negative and uncertain statements. Structured filters require positive evidence. [Interpretation guide](docs/data.md).

## CLI for people and agents

Install [Deno](https://deno.com/) 2.9 or newer, then install the JSR package:

```sh
deno install -g --allow-read --allow-net --allow-env -n cccc jsr:@corbet-labs/cccc@0.3.0/cli
cccc list --query "[?brand=='ezcap'].{id:id, model:model}"
cccc show ezcap-401
cccc compare ezcap-401 ezcap-406
cccc list --table
cccc schema
```

Deno delays newly published dependencies for 24 hours. To install this pinned
release during its first day, add `--min-dep-age=0` to the install command.

JSON is the default output; `--table` gives a readable table. JMESPath queries execute locally over the original device objects. `compare` returns the selected full records in argument order. Every data command accepts `--source` with a site URL, JSON URL/file, immutable snapshot URL or repository `data` directory. Remote site reads verify the manifest's SHA-256. Use a saved snapshot URL to pin a research revision. No account or API key is required for catalogue reads.

The package is published on JSR; no npm command or Python environment is needed.
Deno resolves its dependencies, including libraries hosted on npm. The command
needs read access for local catalogues, network access for published snapshots,
and environment access for CLI settings. It has no write or subprocess permission.

```sh
deno task cli validate --source data
deno task cli show ezcap-401 --source data
deno task cli export --source data --format json > catalogue.json
```

## MCP and AI skills

Run `cccc mcp` to serve the same validated catalogue over stdio. AI clients can
search, inspect, compare, read observed prices, and draft/validate contributions.
Contribution tools return YAML and diffs; they do not write, push or merge.
Use `--prices-source` to read a separate price snapshot. Restricted or expired
feed data is excluded, and unavailable sources explicitly fall back to historical
research. [MCP configuration and tools](docs/mcp.md).

A public read-only Streamable HTTP endpoint is served at
`https://c4.corbet.ch/mcp` (tools: `catalogue_info`, `search_devices`,
`get_device`, `compare_devices`, `get_prices`; no contribution tools).
`/llms.txt` (served from `src/routes/llms.txt/`) summarizes the catalogue, data URLs, MCP endpoint and CLI.

`cccc skills list` lists the bundled `cccc-query` and `cccc-contribute` skills;
`cccc skills show NAME` prints one. The canonical instructions live in `skills/`
and ship in the JSR package for use by existing AI clients.

## The database is Git

Edit `data/devices/<id>.yaml`, one file per stable device identity. Existing dated offers remain historical research; new live prices belong in the separate price store. Metadata, suppliers and search history also live in readable YAML. Git history and blame retain attribution; submit corrections through a normal pull/merge request. The specification catalogue remains usable independently of the live price service.

The build validates syntax, structure, IDs, evidence references, dates and price ranges. It rejects duplicate keys, aliases, custom tags and unsafe numbers. Validation cannot prove hardware claims. Read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting.

Published snapshots are generated, **not an editable database**, and are not committed: any earlier snapshot is reproducible by building its Git revision (the manifest records it). `snapshots/` only keeps the small first baselines. Builds regenerate JSON/SQLite/CSV downloads and a static read API:

- `/api/v1/manifest.json`: revision, hash, record count and immutable dataset URL.
- `/api/v1/snapshots/<sha256>.json`: full catalogue, cached immutably.
- `/api/v1/index/<sha256>.json`: compact index (identity, facets, capture modes, offers, price indicators, search text) that the website loads first; no sources, notes, claims or spec prose.
- `/api/v1/devices/<dataset-hash-prefix>/<id>.json`: one full record, fetched when a detail or comparison view opens. The manifest's `index_url` and `devices_url` locate both.
- `/api/v1/schema.json`: contribution structure.

A dirty build sets `source_revision` to null and marks `source_dirty`; publish only a clean build. Generate and commit a changed snapshot with its YAML inputs, then rebuild from that clean commit. Browser and CLI read the same published catalogue.

## Prices and affiliates

`prices/` contains a separate SQLite-compatible observation store with latest and
history reads, authenticated writes, and stable offer identities. Browser price
states distinguish observed, stale, historical, unavailable and unknown values.
Original research is preserved. Source, merchant and verified affiliate links
remain separate. Licensed feed observations require explicit display/history
permissions and expiry; private or expired observations are withheld.

`prices/indicators.yaml` holds the static indicators (list, archived, quote, unknown), reviewed in Git like specifications; see [docs/prices.md](docs/prices.md#static-price-indicators).

Live merchant collectors and a production database provider have not been enabled.
Geizhals, Amazon, eBay and AliExpress access findings are in [docs/prices.md](docs/prices.md).
Programme access and credentials must be established before a collector can run.

## Browser chat

The source includes ccht's assistant panel (released package, unmodified)
with an accounts button in the header, source-linked Markdown, catalogue tools, correction
proposals and Stop. Visitors chat through the free keyless Pollinations provider
by default, the browser built-in model where available, their own OpenRouter
account (OAuth PKCE, key kept in the browser, requests sent directly to OpenRouter),
or the bounded relay at `/api/ai/*` while it reports free capacity.
No provider is ever tried automatically as a fallback.
Conversation state, history and catalogue tools execute in the browser. The panel
also offers "Ask your own assistant" links and the public MCP endpoint
(`https://c4.corbet.ch/mcp`, see `/llms.txt`).

The owner sets `CCCC_GROQ_API_KEY` and `CCCC_OPENROUTER_API_KEY` as Netlify
environment variables (either may be omitted). The relay serves only the pinned
free models, falls through on rate limits before the first streamed byte, and
answers 429 `cccc_free_capacity_exhausted` when all are used up. Model list, chain
and guards: `src/chat/README.md`. Tests exercise the real ccht agent and providers, relay behavior and
browser controls with provider fixtures. Deployment is a separate operator step.

## Development

Deno 2.9 or newer:

```sh
deno install
deno task verify
deno task dev
```

SvelteKit generates static pages and downloads in `dist`. The Netlify integration serves those assets alongside Edge routes for CDN-cached prices and the chat relay, plus a short scheduled merchant collector writing private Blobs. Git YAML remains authoritative for specifications, and all 107 original research offers remain historical references. Development starts at `http://127.0.0.1:4173`. `deno task verify` checks types, Svelte, regression tests, CLI/MCP integration and the production build. For browser checks, start `deno task preview`, point `CCCC_CDP` at an existing isolated Chromium debugging endpoint, then run `deno task browser-test`. `deno task perf` drives the same Chromium over CDP and reports time to first rows, DOM nodes, long tasks and keystroke cost on a 390 px, 4x-throttled phone profile and on desktop (see [docs/v2.md](docs/v2.md) for the budget).

`src/core/` owns catalogue validation, queries, contribution drafts, price visibility and tool definitions. The website, CLI, MCP server and ccht tools reuse it. `mod.ts` exposes the browser-safe library; the `/load` export adds filesystem/HTTP loading, `/cli` runs the command and `/mcp` exposes the stdio server. Commander, the official MCP SDK, JMESPath, YAML and Ajv supply the CLI and validation machinery. ccht supplies the chat and accounts components as a released package; application and build code use TypeScript.

Direct Git contributions are the editing interface. Netlify deployment and production price-collection activation are explicit operator steps; the prepared code does not establish that either is live. CLI/MCP publication remains on JSR. Manual release is temporary while delivery infrastructure is impaired; CI/CD configuration is outside this change.

[Manual Netlify deployment](docs/netlify.md) documents the prepared static/Edge
routes, scheduled collector, free-plan checks and independent country/language
preferences. Deployment and collector activation are explicit operator steps.

## License

[FSL-1.1-ALv2](LICENSE.md), with the fixed two-year transition to Apache-2.0. Dependencies retain their own licenses. The chosen name has unrelated bare npm/crates.io namesakes; this repository does not claim those packages. [Name history](docs/name-check.md).
