# Research schema and interpretation

Authoritative records live in `data/devices/<id>.yaml`; catalogue metadata, suppliers and search history also live in YAML. The generated JSON dataset has metadata, devices, suppliers and search_log arrays. Each device has a stable id, brand/model/category/origin, a specification object, capture modes, offers, HDCP/chipset claims, sources, research status and notes.

SQLite exports tables metadata, devices, specs, capture_modes, claims, offers, sources, device_sources, suppliers and search_log. Device-specific tables join on devices.id. Nested details remain in JSON columns, and the full original device record is retained. Duplicate source URLs have one global row while per-device source metadata/revisions are preserved in device_sources.details_json.

Each mode preserves resolution, frame rate, format/codec, bit depth, HDR, OS/app conditions, source URL and evidence type. A mode's optional `conditions` text records a hardware revision, firmware, software, input or other limit that applies to that mode only; it is shown with the mode and never widened to the whole device. A missing property remains unknown. Minimum resolution matches at or above the requested size. Peak 4K capture is derived only from explicit 3840/4096 × 2160 modes; an 8K timing cannot invent a 4K timing. Overall device peak includes all recorded output paths, which are shown separately.

The same mode must satisfy every active capture constraint. Published codec/path fields take precedence; conservative category inference identifies ordinary USB/PCIe routes when the record does not establish a different path. Ambiguous formats, per-format rate limits and undocumented encoded interfaces are unknown rather than guaranteed matches. Use the optional unknown-specification toggle to retain possible leads; those rows receive a label.

`specs.input_interfaces` lists a device's video inputs (hdmi, sdi, displayport, dvi, vga, analog, ip). A mode's `input` names the interface that mode applies to; when a device has a single input, its modes use that input. The input filter requires the same mode to use the selected input whenever capture-mode conditions are active. Older records without an input list count as HDMI when their HDMI input field establishes it; otherwise the input is unknown.

Passthrough rates are parsed from the dedicated passthrough claim, never inferred from HDMI input or capture. HDMI and DisplayPort loops are separate. Implied bandwidth, negated timing and monitor extension are not confirmed loop modes. A matching-loop filter compares explicit 4K loop and capture rates; uncertainty stays visible when requested.

Onboard codec filters are device-level product claims. Hardware silicon/reference capabilities have a separate qualifier. Host OS is an attributed device support mention; it does not guarantee every mode on that OS. Exact mode HDR uses recorded HDR metadata and never treats P010 alone as HDR proof.

HDCP filters describe evidence: positive protected-input claim, blocked capture claim, mixed statements, forum/hands-on observation, or unknown. Compliance, passthrough/version conversion and related-model behavior do not establish protected capture. Open the evidence tab for recording path, source, source type and original statement.

The chip filter matches recorded `chipset_claims[].chipset` labels exactly. Combined parts, alternative parts and family qualifiers stay together; a label is an attributed claim, not verification of every board revision. Unknown labels and claims with only a free-text statement do not supply chip options. CLI and MCP full-record search still includes those statements; website search uses the compact index described below.

Price comparisons remain within one native currency. Fixed/from observations, historical references, unverified prices, quotes and no-offer leads remain distinct. A from/range price may refer to a particular variant. Availability, shipping and tax stay in the offer; no final landed cost is invented.

The research snapshot date is an observation date, not a promise of current inventory or a historical sale's original date. A documented row means published specifications exist, not that hardware has been measured. Partial/catalogue records remain useful leads.
