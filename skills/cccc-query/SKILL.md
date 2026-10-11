---
name: cccc-query
description: Find and compare capture hardware in cccc using sourced catalogue records, simultaneous capture modes and dated seller offers. Use for cccc catalogue queries and evidence-based comparisons.
---

Use the public Capture Card Comparison Catalogue at https://cccc.corbet.ch.
Its records contain attributed claims, partial research and unknowns. Consult
the [interpretation guide](https://git.corbet.ch/corbet-web/cccc/src/branch/main/docs/data.md)
when interpreting capture paths, HDR, HDCP or chipset evidence.

If cccc MCP tools are available, use `catalogue_info` to establish dates,
provenance and schema, `search_devices` for a JMESPath query, then `get_device`
or `compare_devices` to inspect full records. `get_prices` returns historical
offers and explicitly reports whether live prices are available.

Otherwise install the public TypeScript CLI from JSR with Deno 2:

```sh
deno install --global --name cccc --allow-read --allow-net --allow-env jsr:@corbet-labs/cccc/cli
cccc list --query "[?contains(model, '401')].{id:id, brand:brand, model:model}"
cccc show ezcap-401
cccc compare ezcap-401 ezcap-406
```

Every data command accepts `--source` with a site, immutable JSON snapshot,
JSON file or repository data directory. A site read verifies the manifest's
snapshot hash. Pin the snapshot URL for reproducible comparisons. The MCP
server freezes one validated catalogue when started; reconnect to refresh it.
Do not attribute a Git revision when provenance says it is unknown.

JMESPath evaluates the original device array. Keep every simultaneous capture
constraint within one mode. For example, this query retains devices with an
explicit 4K60-or-higher NV12 mode:

```text
[?length((specs.capture_modes || `[]`)[?width >= `3840` && height >= `2160` && fps >= `60` && format=='NV12']) > `0`]
```

Preserve these distinctions in the answer:

- Capture, passthrough, local recording and encoded host/network output are separate paths. Independent maxima cannot establish one mode.
- P010 or 10-bit alone does not establish HDR. Negated text, compliance and related-model reports do not establish positive support.
- Keep currency, price type and budget within one offer. Preserve ranges, variants, dates, shipping and tax; do not invent exchange rates or a final landed cost.
- Unknown is not unsupported. Vendor claims are not measurements, and dated prices or stock observations are not current availability.

Cite device IDs, source URLs, observation dates and the research snapshot or
revision when available. Include variant, firmware, OS and application scope
where recorded. Describe missing evidence directly, and qualify leads instead
of turning uncertainty into a guaranteed match.
