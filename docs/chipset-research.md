# Chipset evidence update — 2026-10-14

This pass fills chipset fields for the chip dropdown. It does not claim that every
catalogue device now has a known chipset, or that published chip capabilities are
available in every finished product.

## Existing evidence made filterable

57 device records already had sourced manufacturer statements naming chips, but
their `chipset_claims` omitted `chipset`. Those part/family names are now structured.
The original statements, source URLs, observation dates, capture modes and other
specifications are preserved. This is a transcription of the existing research,
not a new observation of all 57 source pages.

The records cover ACASIS, Delock, Gospell, LinkPi, LogiLink and StarTech.com. Compound
chip lists remain compound labels; product families, suffixes and the GN-1846
mention on a GN-1854 page retain their original context. Manufacturer prefixes
follow the cited wording and are not silently inferred or merged.

Spot checks reconfirmed the [ACASIS VC-002 MS2130 claim](https://www.acasis.com/products/acasis-4k-hdmi-capture-card-usb-3-0-hdmi-to-usb-a-c-1080p-60fps-vc-002),
[StarTech USB3HDCAP MST3363CNK-170 datasheet](https://media.startech.com/cms/pdfs/usb3hdcap_datasheet.pdf),
[LinkPi ENC2 V2 HI3531DV200 specification](https://linkpi.cn/archives/1503), and
[Delock 88309 MS2109 specification](https://www.delock.com/produkt/88309/merkmale.html).
Only chip identification was checked; this pass does not refresh the rest of those
products' specifications or historical offers.

## Newly recorded evidence

- Teradek Ace Micro TX and Ace 750: manufacturer product pages identify the BB3
  wireless-video chipset. The [Ace Micro page](https://teradek.com/products/ace-micro-tx)
  explicitly identifies the shared BB3 platform in the Bolt 4K, Bolt 6 and Bolt 7
  series as well. Claims for those three records are qualified as series-level RF
  chip identification. Neither host capture codecs nor every board revision are
  inferred. The [Ace 750 page](https://teradek.com/pages/ace) identifies its own chip.
- ezcap 331: the [Cultists Network review](https://cultists.network/9532/ezcap-gamedock-ultra-review/)
  published on 2022-10-09 identifies a photographed 331 board and its ezcap321
  marking. Inspection of the linked full-resolution photograph also establishes
  the visible ITE IT66021FN marking. Both claims are limited to that photographed
  unit. The vendor behind the ezcap321-marked silicon remains unknown; other ezcap
  models and later revisions are not inferred. The publisher's images are linked,
  not redistributed.

All seven new claims have a 2026-10-14 observation date and reference sources in
their device records. Existing source observation dates are retained where a URL
was already present; the new claim date identifies this narrower recheck.

## Remaining gaps and unsuccessful searches

An additional pass targeted the 69 StarTech.com records and 51 Delock records
without a chip claim, plus three SIIG records with usable manufacturer product
URLs. All 69 StarTech datasheets and the three SIIG pages were retrieved and their
text searched for chip identifiers. No additional part number was found. A SIIG
SDI converter's generic core-chip ESD rating does not identify its silicon.

All 51 direct Delock datasheet downloads returned HTTP 401. They remain unresolved;
an unavailable source is not evidence that a device has no identifiable chip.

The LinkPi ENC4S page names an ARM CPU architecture, but not a chip part number.
Elgato support articles mention the computer's USB controller chipsets, which do
not establish the capture card's own silicon. Targeted ezcap searches did not
establish the 401's chip. None of those names were assigned to the devices.

63 devices gained filterable chip evidence in this pass, increasing coverage from
48 to 111 of the 2,949 records. The remaining 2,838 records still lack a structured
chip identification. Filling those requires further exact-model sources or board
inspections; it cannot be derived from similar enclosures, USB IDs alone, generic
CPU architectures or headline video capabilities.
