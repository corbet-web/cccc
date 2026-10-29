Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): gomax-cap-502mjz, gomax-ex-1273ct, gomax-ex-57clz, gomax-ex-57clz-e, gomax-ex-57iph.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- gomax-cap-502mjz · specs.os_support · omission · record has no os_support field → source bullets state "Works on multiple operating system platforms (Windows 7/8.1/10, Mac and Linux OS)" (https://www.gomax-electronics.com.tw/products/view/171)
- gomax-ex-1273ct · specs.control · omission · record says "Two-way IR 38-56 kHz over IP" → source bullets say "Supports IR (20KHz~60KHz) extension over IP" while the spec table says "IR Frequency 38—56 KHZ"; the wider bullet range is not preserved (https://www.gomax-electronics.com.tw/products/view/1039)
- gomax-ex-57clz-e · notes · omission · record note says only "the same resolution-table conflict applies" → source spec table Max. Resolution is "1080p@60 (4:2:2—12bits) / 1080p@60 (4:4:4—8bits)" while bullets/overview claim "Supports 4K2K@60 4:4:4 8bits"; the conflicting table value is not stated in the record (sibling gomax-ex-57clz states both) (https://www.gomax-electronics.com.tw/products/view/1029)
- gomax-ex-57iph · specs.control/notes · omission · record says "IR pass-through" with note "IR-only control" → source SPECIFICATIONS table lists "RS232 Control: Full Duplex (115,200 bps)" alongside "IR Control: One Way"; the RS-232 row is not preserved (https://www.gomax-electronics.com.tw/products/view/259)
- gomax-ex-57iph · notes (latency) · omission · record note says "1080p60 latency of 380-430 ms stated" → source SPECIFICATIONS table also lists "Latency: 2 frames (33ms) Max."; the conflicting table value is not preserved (https://www.gomax-electronics.com.tw/products/view/259)
