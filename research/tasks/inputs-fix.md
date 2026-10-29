Cleanup task: no new devices. These existing records have no "specs.input_interfaces":

10moons-sdk2000, benfei-000408-usb-c-capture-card, gospell-g3-asi, hagibis-g10w, hagibis-g11w, hagibis-g6w, hagibis-ga10, hagibis-swc05, hagibis-swc06, hagibis-swc08, hagibis-swc11-swc12, macrosilicon-ms2108, teradek-ace-micro, teradek-bolt-mobile-rx, teradek-t-rax, terratec-grabster-extreme-hd, tevii-d751, thxtek-ej52x-design-lead

For each record: open its cited sources (and the manufacturer's product page or manual if the sources don't say) and set "input_interfaces" to the wired video inputs a source states: hdmi, sdi, displayport (including USB-C DisplayPort Alt Mode), dvi, vga, analog (composite, S-Video, component), ip. A receiver unit that takes no wired video input (e.g. the RX side of a wireless link) gets an empty list []. When a device has several inputs and capture modes, set each mode's "input" where the source ties the mode to an input. If a source states the input but the record's "hdmi_input" text is empty or wrong, correct that text too; add a source to "sources" only for a page you actually used.

Change nothing else in these records and touch no other file. If no source states a record's inputs, leave it unchanged and list it under Open questions. There are no new devices to add, so "Found but not added" stays empty.
