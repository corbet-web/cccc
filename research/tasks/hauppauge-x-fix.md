Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): hauppauge-hd-pvr-60, hauppauge-hd-pvr-pro-60, hauppauge-hd-pvr-rocket, hauppauge-impactvcb.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- hauppauge-hd-pvr-rocket · 1920x1080 fps 30 (1080i) modes, hdmi + analog · unsupported · record says interlaced 1080i input records as 1920x1080 fps 30 → source FAQ only lists bare "1080i" with no field/frame rate (https://www.hauppauge.com/pages/products/data_hdpvr-rocket.html)
- hauppauge-hd-pvr-60 · 1280x720 fps 30 capture mode · omission · record omits 720p30 → source Recording formats list includes 720p30 (https://www.hauppauge.com/pages/products/data_hdpvr60.html); same issue in: hauppauge-hd-pvr-pro-60 (https://www.hauppauge.com/pages/products/data_hdpvrpro60.html)
- hauppauge-impactvcb · specs.host_interface · unsupported · record says "32-bit PCI, bus-master slot" → source says "bus-master PCI slot" / "bus-mastering PCI bus slot"; "32-bit" on the page refers to Windows XP driver support, not bus width (http://web.archive.org/web/20150109213609/http://www.hauppauge.com/site/products/data_impactvcb.html)
