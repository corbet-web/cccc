Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): rgblink-ask-nano, rgblink-ic2, rgblink-mini-iso, rgblink-msp211, rgblink-msp312, rgblink-msp318-4, rgblink-msp415, rgblink-msp530.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- rgblink-ic2 · passthrough · unsupported · record says DIP switch selects TX or RX → source spec table lists no DIP switch, only universal transmitter/receiver roles (https://www.rgblink.com/msp-h-264-h.265-encoder-decoder/ic2.html)
- rgblink-ic2 · encoded_host_output · overstated · record says receiver shows multiple sources with zoom, overlay, splicing and OSD → source says flexible layouts with zoom and overlay only; no splicing or OSD named (https://www.rgblink.com/msp-h-264-h.265-encoder-decoder/ic2.html)
- rgblink-mini-iso · audio · omission · record says two 3.5 mm external inputs and one 3.5 mm output → source lists 2× 3.5 mm External Audio Input plus 1× 3.5 mm External Analog Input plus output (https://www.rgblink.com/mini-series/mini-iso.html)
- rgblink-msp312 · hdcp_claims status · overstated · record says claimed_supported → source says only "HDCP 2.2 compliant" with no protected-capture statement (https://www.rgblink.com/msp-signal-converter/msp-312.html); same issue in: rgblink-msp318-4, rgblink-msp415
- rgblink-ask-nano · model · wrong · record says TX 450-0101-02-0 plus RX 450-1002-01-1 → source Product Code lists 450-1004-01-0 Meet Set and 450-1002-01-0 Starter Set (https://web.archive.org/web/2024id_/https://www.rgblink.com/productsinfo.aspx?id=93)
- rgblink-msp530 · input_interfaces hdmi · unsupported · record presumes hdmi from series context and admits must be re-verified → source page errors (Object reference), no medium/connectors recovered (https://web.archive.org/web/2024id_/https://www.rgblink.com/productsinfo.aspx?id=188)
- rgblink-msp211 · model order-code · omission · record gives MSP 211 with no order code → source Product Code lists 600-0211-01-0 MSP 211 with Spec V1.0 PDF (https://web.archive.org/web/2024id_/https://www.rgblink.com/productsinfo.aspx?id=120)
