# Use cccc through your AI

The same Python package provides the human CLI and an MCP server. It uses the
[official Python MCP SDK](https://py.sdk.modelcontextprotocol.io/) v2 over stdio.
An AI application with local MCP support launches the process; no API key,
catalogue account, hosted AI provider or database service is required.

```sh
uv tool install git+https://git.corbet.ch/corbet-web/cccc.git
cccc mcp
```

Or configure a client to launch it without a persistent tool installation:

```json
{
  "command": "uvx",
  "args": ["--from", "git+https://git.corbet.ch/corbet-web/cccc.git", "cccc", "mcp"]
}
```

Put that command/argument pair in your application's stdio MCP configuration.
Configuration field names and installation locations vary by application. From
a source checkout, use `uv run cccc mcp --source data`; for an installed package,
append `--source` with an absolute data-directory path, JSON file, site URL or
immutable snapshot URL. The default source is `https://cccc.corbet.ch`.

To read a configured price service, append
`--prices-source https://example.org/api/v1/prices` or a saved price-snapshot
JSON file. This option is explicit: using a local catalogue alone makes no
price-service request. Only public read operations are exposed.

The process reserves stdout for the protocol and sends diagnostics to stderr.
It exposes no listening port and has no hosted model integration. A browser
cannot launch a local stdio process; this interface is for MCP applications.

## Tools

| Tool | Arguments | Result |
| --- | --- | --- |
| `catalogue_info` | none | Metadata, record count, provenance and contribution schema |
| `search_devices` | `query` (JMESPath; default `@`) | The same result as `cccc list --query` over original device objects |
| `get_device` | `device_id` | Complete evidence-bearing device record |
| `compare_devices` | `device_ids` | Complete records in requested order |
| `get_prices` | `device_ids` | Configured price observations or explicit historical fallback, retaining currency/shipping/tax details |
| `draft_contribution` | `device` (complete JSON object) | Validated YAML, proposed path and diff; no writes |
| `validate_contribution` | `yaml_text` (one device) | Validation result and errors; no writes |

All tools are read-only. There are no file-writing, Git, account, push or merge
tools. Invalid query/lookup/draft calls return protocol tool errors; invalid
YAML validation returns `valid: false` and its errors. Validation checks the
shared CLI schema, safe YAML/JSON values, IDs, source references, dates and
price ranges. It cannot verify the truth of a hardware claim.

`get_prices` preserves every original offer, even one with no recorded amount.
Without a configured service, it labels observations `origin: historical`,
`availability: unknown`, `price_service_available: false` and
`live_prices_available: false`. A missing, unreachable or invalid price source
produces the same fallback with `price_service_error` explaining the failure.

A configured source must follow the [latest-observations contract](prices.md).
The server validates its schema version, identities, dates, URLs, currency and
price ranges, and rejects unknown devices or duplicate observations/offers.
It returns original observation fields and `generated_at` unchanged, and
refreshes that source on each price-tool call. `price_service_available` reports
read success; `live_prices_available` reports whether the selected observations
include `origin: live`. Neither flag asserts freshness or purchasability. No
universal freshness window, currency conversion or landed cost is inferred.
The server never writes to the merchant pricing database.

Feed/API observations require an explicit `source_policy`. Local snapshots and
remote reads both exclude expired or non-public observations, require history
permission for historical observations, and remove embedded `price_history`
when history publication is forbidden. A successful restricted read returns
only permitted observations; it does not revive an older restricted quote.
Validation errors identify fields without exposing rejected private payloads.

## Evidence and revisions

The server loads and validates one catalogue on startup. Its tools consistently
read that revision; reconnect to refresh. Remote site/manifest reads verify the
snapshot's exact SHA-256, and immutable JSON URLs verify their digest filename.

Every result carries `provenance`: requested source, snapshot URL/hash where
available, and the manifest's `source_revision`/`source_dirty` when supplied.
Direct JSON and local YAML sources have no asserted Git revision; these fields
remain null. `content_sha256` hashes the validated JSON values with sorted keys
and compact UTF-8 encoding. It identifies loaded content and differs from the
publication hash of the original snapshot bytes. A contribution draft records
this baseline so a contributor can check for changes before applying it.

Keep capture constraints inside one `capture_modes` predicate, and price
constraints inside one `offers` predicate. Independent maxima do not establish
simultaneous capture; multiple offers cannot establish a single price. Inspect
full records before recommending hardware and cite URLs, observation dates and
variant/firmware/OS caveats. [Interpretation guide](data.md).

Drafts replace the complete record with the same ID, or propose a new device
file. Their diff compares canonical YAML renderings of the records, so it
describes data changes rather than the checkout's original formatting. Review
the full result and preserve unrelated evidence. Apply the YAML yourself in a
checkout, run `cccc validate --source data`, and follow
[CONTRIBUTING.md](../CONTRIBUTING.md) for the ordinary GitLab merge-request
workflow and contributor agreement. Neither drafting nor validation submits
a contribution or affirms that agreement.

## Portable skills

The repository includes provider-neutral instructions:

- [cccc-query](../skills/cccc-query/SKILL.md) for finding and comparing evidence.
- [cccc-contribute](../skills/cccc-contribute/SKILL.md) for drafting and checking Git YAML contributions.

Copy the applicable skill directory into your AI application's supported skill
location, or ask it to read the `SKILL.md` directly. The skills use the MCP
tools when available and the same CLI as a fallback; neither depends on a
specific model vendor or private environment.

The Python package ships both skills. Read them without cloning the repository:

```sh
cccc skills list
cccc skills show cccc-query
cccc skills show cccc-contribute
```

To install one, create a directory named after the skill in your application's
supported skill location and save `cccc skills show <name>` to its `SKILL.md`.
