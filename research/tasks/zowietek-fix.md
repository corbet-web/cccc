Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): zowietek-av-to-hdmi-converter, zowietek-zowiebox-pro, zowietek-zowierec.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- zowietek-zowiebox-pro · capture_modes / capture_summary · omission · record adds 4K60 + 1080p60 encode modes but omits 720p60 → source Resolution row lists 720p50/59.94/60 for input & output on the same spec tab (https://zowietek.com/product/4k60-ndi-video-streaming-encoder-decoder/)
- zowietek-zowierec · 1080p120 mode · overstated · record claims 1080p120 recording → page marketing headline claims 1080p100/120 high-frame-rate recording, but the spec-table Frame Rate row caps 1080/720p encode at 50/60fps and the body text says recording at up to 4Kp30 or 1080p60; contradiction not preserved (https://zowietek.com/product/4k-hdmi-video-recorder/)
- zowietek-av-to-hdmi-converter · notes · wrong · notes say "Output resolutions … are not stated" → page states CVBS is recorded into 1080p MP4/MOV/TS via the AV2HDMI converter (https://zowietek.com/product/4k-hdmi-video-recorder/)
