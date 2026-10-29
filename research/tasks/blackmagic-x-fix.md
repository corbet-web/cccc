Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): blackmagic-decklink-ip-100g, blackmagic-hyperdeck-shuttle-4k-pro, blackmagic-hyperdeck-studio-hd-plus, blackmagic-hyperdeck-studio-hd-pro, blackmagic-video-assist-3g-5in, blackmagic-video-assist-3g-7in.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- blackmagic-hyperdeck-shuttle-4k-pro · H.264 conditions · omission · record says H.264 High/Medium/Low 4:2:0 8-bit for all formats up to 1080p60 → source also lists SDI 4:2:2 10-bit H.264 variant (https://www.blackmagicdesign.com/products/hyperdeckshuttle/techspecs)
- blackmagic-hyperdeck-studio-hd-plus · H.264 conditions hdmi mode · overstated · record says plus an SDI 4:2:2 10-bit H.264 variant on hdmi mode → source lists variant as SDI-only (https://www.blackmagicdesign.com/products/hyperdeckstudio/techspecs); same issue in: blackmagic-hyperdeck-studio-hd-pro
- blackmagic-decklink-ip-100g · IP10 codec note · omission · record note says re-check shows SMPTE 2110-20 uncompressed video with no IP10 → source lineup states IP10 codec supports 2160p59.94/60 via 10G Ethernet and lowers data rate on DeckLink IP 100G, retain as scoped lead (https://www.blackmagicdesign.com/products/decklinkip)
- blackmagic-video-assist-3g-5in · bit_depth · omission · record ProRes/DNxHD 1080p60 modes with no bit_depth → source describes 10-bit precision recording (https://www.blackmagicdesign.com/products/blackmagicvideoassist/techspecs); same issue in: blackmagic-video-assist-3g-7in
