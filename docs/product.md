# Product scope

cccc is a research catalogue for capture hardware. Its useful unit is a sourced device record with independent capture modes, passthrough claims and seller offers. It helps investigate both purchasable cards and chipset/OEM platforms.

The product is a static Svelte explorer plus a Deno/TypeScript CLI and MCP server over a Git-backed YAML database. It reads a reviewed research snapshot, needs no specification backend service and exports portable data. Filter URLs and comparison selections can be shared. It keeps lower-spec, uncertain and historical findings accessible.

The explorer is built for a phone: the first rows of the default view are prerendered into the HTML, filtering, search and sorting run in a Web Worker over the compact index, only the rows near the viewport are in the DOM (virtual list, ARIA table), and a page view makes no function or edge invocation (price reads are CDN-cached, the market comes from the browser time zone). `deno task perf` measures it; the budget is in [v2.md](v2.md).

Future work should be driven by new evidence: exact board revisions, measured simultaneous mode limits, source/firmware-specific HDCP observations, codec transport, EDID controls, supplier quotations and shipping costs. Automated freshness jobs, contribution accounts and inventory integrations are not implemented.

No procurement decision is made by a quick view, comparison selection or sort order. A published mode can be conditional on software, OS, bandwidth, chroma or firmware. Product-level HDR does not establish HDR in every capture mode, and H.26x hardware capability does not establish compressed USB output.

Product name: cccc — Capture Card Comparison Catalogue. Public host: c4.corbet.ch. The TypeScript package is published as `@corbet-labs/cccc` on JSR; the installed command remains `cccc`. Bare npm, crates.io and PyPI names have unrelated owners.
