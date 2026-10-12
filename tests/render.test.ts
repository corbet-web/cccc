import test from 'node:test';
import assert from 'node:assert/strict';
import {prepare} from '../src/filters.ts';
import type {Device} from '../src/model.ts';
import {comparison, modeTable} from '../src/render.ts';

const source = 'https://example.com/spec';
const device: Device = {
  id: 'example-revision-mode', brand: 'Example', model: 'Revision mode', category: 'usb_capture',
  specs: {capture_modes: [
    {width: 3840, height: 2160, fps: 30, format: null, codec: null, source_url: source, evidence_type: 'manufacturer'},
    {width: 3840, height: 2160, fps: 60, format: 'MJPEG', codec: 'MJPEG', conditions: 'Latest revision <rev 3> only', source_url: source, evidence_type: 'manufacturer'},
  ]},
  sources: [{url: source}], offers: [], notes: [], hdcp_claims: [], chipset_claims: [], research_status: 'documented',
} as Device;

test('mode conditions stay attached to their mode and are escaped', () => {
  const entry = prepare([device])[0];
  const table = modeTable(entry), rows = table.split('<tr>').slice(2);
  assert.equal(rows.length, 2);
  assert.doesNotMatch(rows[0], /Latest revision/);
  assert.match(rows[1], /Latest revision &lt;rev 3&gt; only/);
  assert.doesNotMatch(table, /<rev 3>/);
  assert.match(comparison([entry]), /Latest revision &lt;rev 3&gt; only/);
});
