Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): ddmall-hem-2k, ddmall-hem-4k, ddmall-hev-4kw.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- ddmall-hem-2k · encoded_host_output · omission · record lists RTP/RTSP/RTMP(S)/UDP/TCP/HLS/SRT without ONVIF → overview states ONVIF among protocols ("SRT, HLS, RTMP(S), RTSP, ONVIF, RTP, TCP, UDP") (https://www.ddmalltech.com/products/oem-ready-hdmi-encoding-module-starter-kit); same issue in: ddmall-hev-4kw (overview RTP omitted), ddmall-hem-4k (overview RTP/TCP/Multicast/Unicast omitted)
