---
name: cccc-contribute
description: Draft and validate evidence-based cccc device YAML additions or corrections for the existing Git contribution workflow. Use when contributing research to the Capture Card Comparison Catalogue.
---

The authoritative database is `data/devices/<id>.yaml` in
[corbet-web/cccc](https://git.corbet.ch/corbet-web/cccc). Read
[CONTRIBUTING.md](https://git.corbet.ch/corbet-web/cccc/src/branch/main/CONTRIBUTING.md)
and the [interpretation guide](https://git.corbet.ch/corbet-web/cccc/src/branch/main/docs/data.md)
before changing claims. Edit YAML; generated snapshots and JSON/CSV/SQLite
exports are publication outputs.

For an existing device, retrieve its complete record and preserve unrelated
evidence. Check the exact identity, revision and firmware before changing it.
For a new device, provide the required fields from `cccc schema` or MCP
`catalogue_info`; do not copy a similar product's claims into unknown fields.
Use a stable ID matching its filename. Keep unknowns as null or omission.

Add source URLs to `sources`, then reference those exact URLs from capture
modes, offers and chipset/HDCP claims. Include observation dates and known
variant, OS, application, input and recording-path conditions. Preserve
contradictory evidence and related-model scope. Paraphrase the claim; do not
paste a vendor page. Claim validation is not hardware verification.

With MCP, send the complete proposed device object to `draft_contribution`.
It returns a validated YAML file, canonical data diff and baseline provenance.
Review that result; the complete object replaces the existing record in the
draft. `validate_contribution` checks one device YAML in memory. Neither tool
writes files or submits changes, and invalid drafts must be corrected rather
than silently repaired.

Without MCP, install the public Deno CLI from JSR and validate a checkout:

```sh
deno install --global --name cccc --allow-read --allow-net --allow-env jsr:@corbet-labs/cccc/cli
cccc schema
cccc show ezcap-401 --source data
cccc validate --source data
```

Use ordinary mappings/lists and quote text, dates and identifiers. Duplicate
keys, anchors/aliases, custom tags and unsafe numbers are rejected. Keep all
simultaneous capture requirements within one mode and price requirements
within one offer. Never invent specifications, prices, stock, FX conversions
or a final landed cost.

When applying an authorized draft, compare its baseline with the current
checkout, review the YAML diff and validate the complete `data` directory.
Run `deno task verify` for code/filter changes. Explain changed evidence, source
URLs, dates, scope and checks in the contribution description; disclose checks
that could not be run.

External contributors use their existing GitLab identity to fork
https://gitlab.com/corbet-web/cccc and submit a merge request. Follow the current
contribution agreement in `CONTRIBUTING.md`; the contributor must personally
accept it, and an AI must not invent their affirmation. A drafting or validation
request does not authorize pushing, opening a request or merging. Follow the
user's submission instruction and the repository's ordinary review workflow.
