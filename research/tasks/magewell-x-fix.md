Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): magewell-pro-convert-xmit-aio-4k, magewell-usb-capture-sdi-4k-pro, magewell-xi006ausb, magewell-xi200xusb.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- magewell-xi200xusb · os_support · wrong · record says “Windows and Linux listed” → source Supported OS lists only Windows XP/Vista/7/8/8.1/10/Server, no Linux (https://www.magewell.com/tech-specs/xi200xusb); same issue in: magewell-xi006ausb
- magewell-usb-capture-sdi-4k-pro · capture_modes omission · omission · record has only 2× 3840x2160 modes but summary claims 1080p60 → source lists 1920x1080p/1280x720p 23.98/24/25/29.97/30/50/59.94/60 outputs with no 1080p mode recorded (https://www.magewell.com/tech-specs/usb-capture-sdi-4k-pro)
- magewell-pro-convert-xmit-aio-4k · capture_modes codec (1080p60 secondary) · overstated · record says codec “H.264/SpeedHQ” for 1920x1080p60 secondary hdmi/sdi modes → source says H.26x dual streams: Primary up to 4Kp60, Secondary up to 1080p60; simultaneous 1× 4K60 SpeedHQ + H.26x dual streams, SpeedHQ not stated for secondary (https://www.magewell.com/tech-specs/pro-convert-xmit-aio-4k)
