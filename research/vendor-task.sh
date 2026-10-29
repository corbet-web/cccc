#!/bin/bash
# Write a vendor-lineup task file. Usage: vendor-task.sh <slug> "<Brand>" "<research_group>" "<origin>" "<scope hints>"
R="$(cd "$(dirname "$0")" && pwd)"; slug=$1 brand=$2 group=$3 origin=$4 hints=$5
existing=$(ls "$R/../data/devices" | grep "^$slug-" | sed 's/\.yaml$//' | paste -sd ',' - | sed 's/,/, /g')
cat > "$R/tasks/$slug.md" <<TASK
Vendor lineup: **$brand**. Use "research_group": "$group". Use origin "$origin" unless a source contradicts it.

Existing $brand records: ${existing:-none}.

1. Build the complete list of $brand video hardware in scope, current and discontinued: anything that captures, records, encodes, decodes, converts or extends a wired video signal (HDMI, SDI, DisplayPort, DVI, VGA, analog). $hints Establish the real list from the vendor's own website (product pages, spec tabs, datasheets, manuals, support/download pages) and web.archive.org for discontinued products. Don't rely on memory.
2. Add a record for every such product not yet in data/devices (id: "$slug-<model-slug>").
3. If existing records exist, verify them against their sources and correct or extend them (including "input_interfaces").
Skip webcams and cameras, monitors/displays that don't record, microphones, lights, cables and accessories, and RF TV tuners.
TASK
