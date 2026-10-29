#!/bin/bash
# Scope extension for a vendor researched under the old HDMI-only scope.
# Usage: scope-task.sh <prefix> "<Brand>" "<research_group>" "<origin>" "<known skipped or missing products>"
R="$(cd "$(dirname "$0")" && pwd)"; prefix=$1 brand=$2 group=$3 origin=$4 extra=$5
existing=$(ls "$R/../data/devices" | grep "^$prefix-" | sed 's/\.yaml$//' | paste -sd ',' - | sed 's/,/, /g')
cat > "$R/tasks/$prefix-x.md" <<TASK
Scope extension: **$brand**. Use "research_group": "$group" and origin "$origin" for new records.

The catalogue used to cover only HDMI capture. It now covers all hardware that captures, records, encodes, decodes, converts or extends a wired video signal: HDMI, SDI, DisplayPort, DVI, VGA and analog. A previous pass already added these $brand records: $existing.

1. Add every $brand product in the expanded scope that has no record yet (id: "$prefix-<model-slug>"): SDI capture cards and recorders, DisplayPort/DVI/VGA/analog capture, encoders and streaming boxes, decoders, converters, extenders. $extra
2. Add "input_interfaces" to every existing $brand record listed above, from its sources (most are ["hdmi"]; check for SDI, DVI or other inputs). Where a device has more than one input, give each capture mode an "input". Don't change anything else in those records unless a source shows it is wrong.
Establish the product list from the vendor's own website and web.archive.org; don't rely on memory. Skip webcams and cameras, monitors/displays that don't record, microphones, lights, cables and accessories, and RF TV tuners.
TASK
