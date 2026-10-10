# Product scope

cptr is a research catalogue for capture hardware. Its useful unit is a sourced device record with independent capture modes, passthrough claims and seller offers. It helps investigate both purchasable cards and chipset/OEM platforms.

The first product is a static, browser-local explorer. It reads a reviewed research snapshot, has no backend service and exports portable data. Filter URLs and comparison selections can be shared. It keeps lower-spec, uncertain and historical findings accessible.

Future work should be driven by new evidence: exact board revisions, measured simultaneous mode limits, source/firmware-specific HDCP observations, codec transport, EDID controls, supplier quotations and shipping costs. Automated freshness jobs, contribution accounts and inventory integrations are not implemented.

No procurement decision is made by a quick view, comparison selection or sort order. A published mode can be conditional on software, OS, bandwidth, chroma or firmware. Product-level HDR does not establish HDR in every capture mode, and H.26x hardware capability does not establish compressed USB output.

Working name: cptr. Intended web host: cptr.corbet.ch. PyPI already has an unrelated cptr package/CLI; npm/JSR scopes and distro indexes have a dated absence check, not a reservation. No registry publication is required for the static app.
