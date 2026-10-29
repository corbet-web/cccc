Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): lontium-lt6911gx, lontium-lt6911gxd, lontium-lt6911uxb, lontium-lt6911uxc, macrosilicon-ms2109.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- macrosilicon-ms2109 · capture_modes[1] 1920x1080@30 MJPEG · unsupported · record says format MJPEG / codec MJPEG → source says "Support YUV&JPEG mode" with "Max output resolution: 1920x1080@30Hz", no MJPEG string on page (http://en.macrosilicon.com/info.asp?base_id=2&third_id=50)
- lontium-lt6911gx · specs.audio · overstated · record says "Up to 8-channel I2S and SPDIF audio output at 32 to 192 kHz" → brief says I2S 32~192 KHz but SPDIF only "at up to 192KHz" with no 32 kHz lower bound (https://www.lontiumsemi.com/uploadfile/202606/ad3449c74f5103728010ff9bbdd7c829.pdf); same issue in: lontium-lt6911gxd, lontium-lt6911uxb, lontium-lt6911uxc
- lontium-lt6911gx · notes · wrong · record note says detail page states "4K@144 with 10/12-bit depths" → detail page states "up to 4K@144Hz RGB/YCbCr4:4:4/YCbCr4:2:2 8bpc or YCbCr4:2:0 12 bpc" (10bpc applies to 8K@30, not 4K@144) (https://www.lontiumsemi.com/MIPI_LVDS_TTL/681.html)
