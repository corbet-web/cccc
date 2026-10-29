Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): umagicap-umm2, umagicap-yk960d, umagicap-yk961d, umagicap-yk980, umagicap-yk981.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- umagicap-yk960d · capture_modes 1920x1080p60 ×3 (hdmi/vga/analog) · overstated · record binds overall maximum “1080p60” to each input → source states overall “H.264 HD hardware encoding up to 1080p 60FPS” / “Video capture resolution: 1080p” with no per-input recording rate (https://www.umagicap.com/js/umagicap.js); same issue in: umagicap-yk961d, umagicap-yk980, umagicap-yk981, umagicap-umm2 for 1080p60 per-input, and 1280x720p60 per-input modes in umagicap-yk961d, umagicap-yk980
- umagicap-yk961d · capture_modes omission 1024x768p60, 1280x800p60 · omission · record lists them only in capture_summary/notes, not as modes → source lists “Record resolution: 1920x1080(60p), 1280x720(60p), 1024x768(60p), 1280x800(60p) H.264 MP4” (https://www.umagicap.com/js/umagicap.js); same issue in: umagicap-yk980
