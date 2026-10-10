# cptr

A capture-hardware market explorer. Compare published capture modes, passthrough, onboard encoding, HDR, HDCP evidence, chipset claims and dated seller offers.

The initial research snapshot contains 116 device/platform records. It includes finished devices, OEM/reference platforms, related HDMI processors, partial catalogue entries, possible aliases and historical products. Specifications are attributed claims; no purchase decision or independent compatibility measurement is implied.

## Use the explorer

- Start with a quick view, then refine category, brand, origin, capture modes and passthrough.
- Capture resolution, frame rate, format, output path, bit depth and mode HDR must match one mode. Local H.26x recording is separate from encoded USB and IP output.
- Choose a native currency before using price budgets or price sorting. Price type, currency and budget must match one offer. Historical, unverified, quotation and unknown-price offers remain available.
- Unknown capture/loop specifications are opt-in possible leads when constraints are active. Reset restores every record.
- Open a device for its complete specification, mode matrix, offers, source-attributed HDCP/chipset claims and derivation explanations.
- Compare up to four devices. Comparison items remain selected when the result filters change.
- Filters and comparison IDs are stored in the URL. Export the filtered view as CSV, or download the complete JSON/SQLite/CSV research.

Search matches recorded text, including negative and uncertain statements. Use structured filters to require a positive claim.

## Develop

Node 26 or newer is required for native TypeScript and SQLite build tooling. There is no server/database runtime, external font, analytics dependency or account requirement.

```sh
npm ci --ignore-scripts
npm run verify
npm run dev
```

Open `http://127.0.0.1:4173`. `dist/index.html` is also a portable, self-contained browser artifact.

## Data and maintenance

`data/devices.json` is the sole editable research source in this product. `npm run build` validates it and regenerates the browser, JSON download, normalized SQLite database, CSV tables and counts. Do not edit generated exports.

Keep identity, modes, offers and evidence separate. Every capture-mode, offer and claim reference must also appear in that device's source list. Prices retain their currency, observation date, variant and availability caveats. Unknown is not unsupported; orderability is not independently verified stock.

`src/facets.ts` derives conservative presentation fields without changing source records. Ambiguous prose and scoped/related-model claims retain unknown states; record-specific qualifications are explained beside their derivation. Regression tests cover ambiguous modes, negated codecs, encoding paths, mixed evidence, source fidelity and price history.

See [schema and interpretation](docs/data.md), [name checks](docs/name-check.md) and [product scope](docs/product.md).

## Deployment

Build and validate before using the explicit `wrangler.toml` configuration. Cloudflare Workers Static Assets serves the generated files; no application compute or persistence service is required. The configured product host is `cptr.corbet.ch`.

The source repository is initially private. No public source license or registry package release has been established. The working name collides with an existing PyPI package and CLI; see the dated name check. No package names have been reserved.
