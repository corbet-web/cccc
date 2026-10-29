Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): orivision-1ru-decoder, orivision-okh901.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- orivision-1ru-decoder · specs.video_output · wrong · record says “1 to 4 HDMI-plus-VGA outputs (4K30, 1080p60, 720p)” → source Parameters Output row says “1~4* HDMI+CVBS” and “8* SDI”; HDMI/VGA is only the column header name (https://www.orivisiontech.com/products/h265-1-4-channels-hdmi-sdi-vga-cvbs-video-decoder-1ru)
- orivision-okh901 · specs.conversion distance default · wrong · record says “defaulting to 20 km in marketing text and 10 km single-mode in body and parameters” → source Parameters Optical Fiber Distance says “20KM (default), 40KM 60KM 80KM (Optional)”; 10 km single / 300 m multimode is only the body intro text (https://www.orivisiontech.com/products/4k60-hdmi-kvm-optical-fiber-extender)
