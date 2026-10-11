# Product scope

cccc is a research catalogue for capture hardware. Its useful unit is a sourced device record with independent capture modes, passthrough claims and seller offers. It helps investigate both purchasable cards and chipset/OEM platforms.

The product is a static Svelte explorer plus a Python CLI over a Git-backed YAML database. It reads a reviewed research snapshot, has no backend service and exports portable data. Filter URLs and comparison selections can be shared. It keeps lower-spec, uncertain and historical findings accessible.

Future work should be driven by new evidence: exact board revisions, measured simultaneous mode limits, source/firmware-specific HDCP observations, codec transport, EDID controls, supplier quotations and shipping costs. Automated freshness jobs, contribution accounts and inventory integrations are not implemented.

No procurement decision is made by a quick view, comparison selection or sort order. A published mode can be conditional on software, OS, bandwidth, chroma or firmware. Product-level HDR does not establish HDR in every capture mode, and H.26x hardware capability does not establish compressed USB output.

Product name: cccc — Capture Card Comparison Catalogue. Public host: cccc.corbet.ch. Bare npm and crates.io names have unrelated owners; Python CLI installation from Git does not depend on claiming a registry name.
