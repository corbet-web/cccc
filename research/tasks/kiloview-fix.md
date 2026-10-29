Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): kiloview-cube-r1, kiloview-d300, kiloview-dc230, kiloview-e1, kiloview-e2, kiloview-fn-50, kiloview-fn-60, kiloview-fn-7, kiloview-fn-8, kiloview-n3, kiloview-n30, kiloview-n4, kiloview-rn-3.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- kiloview-cube-r1 · dimensions/power/weight · omission · record has no dimensions/power/weight → source lists 220*231.45*88mm half-width 2U, 1.88kg, ≤20W redundant AC (https://www.kiloview.com/en/products/ndi-sys/cube-r1/)
- kiloview-d300 · dimensions/power/weight · omission · record has no dimensions/power → source lists dimensions/weight/power table on archived page (https://web.archive.org/web/20220119192340/https://www.kiloview.com/en/decoder/h-265-4k/)
- same issue in: kiloview-e1, kiloview-e2
- kiloview-dc230 · host_interface/USB · omission · record says Ethernet only → source lists 1x RJ-45 plus 1x USB 2.0 Type-A (https://web.archive.org/web/20220521064742/https://www.kiloview.com/en/decoder/h264-dc230/)
- kiloview-fn-50 · capture_modes[0] codec/conditions · wrong · record says SpeedHQ 3840x2160p60 with conditions “NDI HB/HX2/HX3” → source says SpeedHQ is NDI HB, HX2/HX3 use H.264/H.265 (https://www.kiloview.com/en/products/rack/fn-50-fn-60-2/)
- same issue in: kiloview-fn-60
- kiloview-fn-50 · capture_modes[0] hdr=true / 4:2:2 10-bit HDR · overstated · record ties 4Kp60 SpeedHQ to 4:2:2 10-bit HDR quality → source has global Input 3840x2160p60 + SpeedHQ/AVC/HEVC + NDI HB/HX YCbCr 4:2:0,4:2:2 + NDI HB 8-bit,10-bit + HDR Support row, no per-mode tie of 4Kp60 SpeedHQ to HDR/10-bit 4:2:2 (https://www.kiloview.com/en/products/rack/fn-50-fn-60-2/)
- same issue in: kiloview-fn-60
- kiloview-fn-50 · capture_modes[2] codec coverage · omission · record has 1920x1080 fps30 SpeedHQ only for 1080i60 → source says 1080i60 input/output encoding on NDI High Bandwidth and H.265, H.265 interlaced variant not recorded (https://www.kiloview.com/en/products/rack/fn-50-fn-60-2/)
- same issue in: kiloview-fn-60
- kiloview-fn-7 · capture_modes codec coverage · omission · record says H.264/H.265 only with conditions citing H.265/H.264/SpeedHQ → source says up to 1080p60 with H.265/HEVC, H.264/AVC, SpeedHQ (NDI), SpeedHQ 1080p60 variant not recorded (https://www.kiloview.com/en/products/rack/fn-7-fn-8/)
- same issue in: kiloview-fn-8
- kiloview-n3 · capture_modes[0].codec · unsupported · record says SpeedHQ → source says FULL NDI HD encoding with no codec named (https://web.archive.org/web/20210708022915/https://www.kiloview.com/en/ndi/3g-sdi/)
- same issue in: kiloview-n30, kiloview-n4
- kiloview-rn-3 · capture_modes[0].bit_depth · omission · record says null → source spec table says Color Depth 8-bit (https://www.kiloview.com/en/products/rack/rn-3/)
