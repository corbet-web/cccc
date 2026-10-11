# cccc — Capture Card Comparison Catalogue

A public, sourced catalogue of capture cards, OEM platforms and related HDMI hardware. Compare capture modes, passthrough, encoding, HDR, HDCP evidence, chipset claims and dated seller offers.

[Explore the catalogue](https://cccc.corbet.ch) · [Canonical repository](https://git.corbet.ch/corbet-web/cccc) · [Contribute on GitLab](https://gitlab.com/corbet-web/cccc)

The initial research contains 116 records, including finished devices, OEM/reference platforms, partial entries, possible aliases and historical products. Specifications are attributed claims. Hardware compatibility and current stock have not been independently measured.

## Explore

All filtering, sorting and comparison run in your browser. Capture resolution, frame rate, format, output path, bit depth and HDR must match **one mode**. Local H.264/H.265 recording is separate from encoded USB or network output. Unknown specifications remain visible when requested.

Choose a native currency for price budgets or sorting. Currency, price type and budget must match **one offer**; shipping, tax, variants and observation dates remain attached. Open a row for complete evidence, or compare up to four records. Filters and selections are shareable in the URL. JSON, CSV and SQLite downloads preserve the full research.

Search includes negative and uncertain statements. Structured filters require positive evidence. [Interpretation guide](docs/data.md).

## CLI for people and agents

Python 3.11 or newer. Install from this repository:

```sh
uv tool install git+https://git.corbet.ch/corbet-web/cccc.git
cccc list --query "[?brand=='ezcap'].{id:id, model:model}"
cccc show ezcap-401
cccc compare ezcap-401 ezcap-406
cccc list --table
cccc schema
```

JSON is the default output; `--table` gives a readable table. JMESPath queries execute locally over the original device objects. `compare` returns the selected full records in argument order. Every data command accepts `--source` with a site URL, JSON URL/file, immutable snapshot URL or repository `data` directory. Remote site reads verify the manifest's SHA-256. Use a saved snapshot URL to pin a research revision. No account or API key is required.

```sh
uv run cccc validate --source data
uv run cccc show ezcap-401 --source data
uv run cccc export --source data --format json > catalogue.json
```

## The database is Git

Edit `data/devices/<id>.yaml`, one file per stable device identity. Metadata, suppliers and search history also live in readable YAML. Git history and blame retain attribution; submit corrections through a normal pull/merge request. No separate database is required to run the product.

The build validates syntax, structure, IDs, evidence references, dates and price ranges. It rejects duplicate keys, aliases, custom tags and unsafe numbers. Validation cannot prove hardware claims. Read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting.

`snapshots/<sha256>.json` is a generated publication archive, **not an editable database**. Retain previously published snapshots so pinned URLs remain usable. Builds regenerate JSON/SQLite/CSV downloads and a static read API:

- `/api/v1/manifest.json`: revision, hash, record count and immutable dataset URL.
- `/api/v1/snapshots/<sha256>.json`: full catalogue, cached immutably.
- `/api/v1/schema.json`: contribution structure.

A dirty build sets `source_revision` to null and marks `source_dirty`; publish only a clean build. Generate and commit a changed snapshot with its YAML inputs, then rebuild from that clean commit. Browser and CLI read the same published catalogue.

## Development

Node 26+, Python 3.11+ and uv:

```sh
npm ci --ignore-scripts
uv sync
npm run verify
npm run dev
```

SvelteKit generates static pages. Cloudflare Workers Static Assets serves `dist`; there is no application server, database service, analytics or runtime account requirement. Development starts at `http://127.0.0.1:4173`. `npm run verify` checks Svelte/types, filter/export regression tests, Python tests and the production build. For browser checks, start `npm run preview` and point `CCCC_CDP` at an existing isolated Chromium debugging endpoint, then run `node scripts/browser-test.ts`.

The Python CLI uses Typer, JMESPath, ruamel.yaml and jsonschema. The build reuses the existing TypeScript evidence/filter code and validates through the Python schema contract. Sveltia is optional; direct Git contributions are the current editing interface.

## License

[FSL-1.1-ALv2](LICENSE.md), with the fixed two-year transition to Apache-2.0. Dependencies retain their own licenses. The chosen name has unrelated bare npm/crates.io namesakes; this repository does not claim those packages. [Name history](docs/name-check.md).
