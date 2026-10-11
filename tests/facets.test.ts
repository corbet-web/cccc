import {loadCatalogue} from '../src/core/load.ts';
import {deriveFacets, type ResearchDevice, type Facets} from '../src/facets.ts';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';

/** Browser-safe, side-effect-free adversarial checks; run explicitly during validation. */
export function runFacetSelfChecks(): number {
  let count = 0;
  const check = (condition: boolean, name: string): void => { if (!condition) throw new Error(`Facet check failed: ${name}`); count++; };
  const f = (specs: ResearchDevice['specs'], extra: Partial<ResearchDevice> = {}): Facets => deriveFacets({ id: 'fixture', specs, ...extra });
  check(!f({ onboard_encoding: 'H.264/H.265 notdocumented' }).h264, 'compressed negative H264');
  check(!f({ onboard_encoding: 'No onboard H.264/H.265 output documented' }).h265, 'negative H265');
  check(!f({ onboard_encoding: 'MJPEG; H.264 software compression' }).h264, 'software codec is not onboard');
  check(f({ onboard_encoding: 'MJPEG; H.264 software compression' }).mjpeg, 'MJPEG survives sibling negative');
  check(!f({ onboard_encoding: 'MJPEG; manual tells OBS to use hostNVENC for H.264' }).h264, 'host NVENC is not onboard');
  check(f({ onboard_encoding: 'H.264/H.265', host_interface: 'USB UVC' }).encodingPaths.join() === 'unspecified', 'generic UVC does not establish encoded USB');
  check(f({ onboard_encoding: 'H.264/H.265', encoded_host_output: 'H26x IP; USB output not established' }).encodingPaths.join() === 'ip', 'negated USB path');
  check(f({ onboard_encoding: 'H.264/H.265', encoded_host_output: 'MJPEG USB; H.264/H.265 for local recording, not USB stream', standalone_recording: 'USB storage' }).encodingPaths.join() === 'local', 'local H26x versus MJPEG USB');
  check(f({ passthrough: '8K60/4K144' }).passthrough4k === 144, '8K rate is not 4K rate');
  check(f({ passthrough: '4K60;1440p144;1080p240' }).passthrough4k === 60, 'lower-resolution timing ignored');
  check(f({ passthrough: '4K60 / 1440p144 / 1080p240' }).passthrough4k === 60, 'slash separators cannot concatenate frame rates');
  check(f({ passthrough: '4096×2160p60 4:4:4' }).passthrough4k === 60, 'chroma digits cannot concatenate frame rate');
  check(f({ passthrough: '4K48–120 VRR' }).passthrough4k === 120, 'range endpoint parsed');
  check(f({ passthrough: 'HDMI2.1loopthrough;4K120not listed' }).passthrough4k === null, 'negated loop timing');
  check(f({ passthrough: 'DisplayPort4K60 monitor extension/mirroring listed;HDMIinput loopout not established' }).passthrough4k === null, 'monitor extension is not HDMI input passthrough');
  check(f({ passthrough: '4K60 implied by bandwidth, not independently tested' }, { id: 'gomax-rec-515uhd' }).passthrough4k === null, 'implied timing not accepted');
  check(f({ hdr_capture: 'HDR10-to-SDR conversion;HDR capture not established' }).hdrCapture === 'unknown', 'tone mapping is not HDR capture');
  check(f({ hdr_capture: 'No HDR input support stated' }).hdrCapture === 'no', 'explicit no HDR');
  check(f({ hdr_capture: 'No per manufacturer FAQ' }).hdrCapture === 'no', 'explicit HDR field exclusion');
  check(f({ vrr: 'Unsupported' }).vrr === 'no', 'explicit VRR exclusion');
  check(f({ vrr: 'Yes;YCbCr420 VRR unsupported' }).vrr === 'claimed', 'conditional VRR limit does not negate overall support');
  check(!f({ onboard_encoding: 'NoMJPEG' }).mjpeg, 'compressed MJPEG negative');
  check(!f({ onboard_encoding: 'NoRaw' }).raw, 'compressed raw negative');
  check(!f({ uvc_uac: 'UVC notdocumented' }).uvc, 'negated UVC');
  check(!f({ uvc_uac: 'Driver-free advertised' }).uvc, 'driver-free not UVC');
  check(f({ os_support: 'Windows10;macOSunsupported;Linuxnotestablished' }).hostOS.join() === 'windows', 'OS-specific negatives');
  check(f({ os_support: 'Windows; does not support Linux; unsupported on macOS' }).hostOS.join() === 'windows', 'OS rejection phrase before token');
  check(f({}, { origin: 'Chinesecontactnumber;corporateoriginnotindependentlyconfirmed' }).originGroup === 'unknown', 'contact number not Chinese origin');
  check(f({}, { hdcp_claims: [{ statement: 'HDCP2.3 compliant', status: 'claimed_supported', scope: 'passthrough', evidence_type: 'manufacturer' }] }).hdcp.join() === 'unknown', 'compliance not bypass');
  check(f({}, { hdcp_claims: [{ statement: 'HDCP2.3 compliance variants differ', status: 'mixed', scope: 'passthrough', evidence_type: 'seller' }] }).hdcp.join() === 'unknown', 'compliance variants not mixed protected-capture evidence');
  check(f({}, { hdcp_claims: [{ statement: 'HDCP version conversion; notproofunencryptedoutput', status: 'unknown', scope: 'passthrough' }] }).hdcp.join() === 'unknown', 'conversion not bypass');
  check(f({}, { hdcp_claims: [{ statement: 'Removal for relatedUMS600; exactX-SuperProbehaviornotdemonstrated', status: 'unknown', scope: 'standalone' }] }).hdcp.join() === 'unknown', 'related model not positive');
  const mixed = f({}, { hdcp_claims: [{ statement: 'Reviewer says HDCP strips', status: 'claimed_supported', scope: 'capture', evidence_type: 'hands_on' }, { statement: 'Protected capture blocked', status: 'claimed_blocked', scope: 'capture', evidence_type: 'manufacturer' }] });
  check(['positive', 'blocked', 'mixed', 'forum'].every(x => mixed.hdcp.includes(x)), 'mixed scoped evidence retained');
  check(f({ onboard_encoding: 'EJ525D silicon contains H.264/H.265; product exposure unverified' }, { id: 'sparkle-ej525dx' }).encodingPaths.join() === 'silicon', 'Sparkle silicon path only');
  check(!f({ onboard_encoding: 'H.264/H.265', encoded_host_output: 'RTSP, SRT; no encoded USB host output established', standalone_recording: 'SD recording' }).encodingPaths.includes('usb'), 'negative encoded USB phrase');
  check(f({ passthrough: '4K60 HDMI output; concurrent loop mode needs verification' }).passthrough4k === null, 'output timing is not verified concurrent loop timing');
  return count;
}

/** Checks known ambiguous records plus immutability and explanatory coverage. */
export function runCanonicalFacetChecks(devices: ResearchDevice[]): number {
  let count = 0;
  const check = (condition: boolean, name: string): void => { if (!condition) throw new Error(`Canonical facet check failed: ${name}`); count++; };
  const byId = new Map(devices.map(d => [d.id, d]));
  const get = (id: string): Facets => { const d = byId.get(id); if (!d) throw new Error(`Missing fixture record: ${id}`); return deriveFacets(d); };
  const expect = (id: string, key: keyof Facets, value: unknown): void => check(JSON.stringify(get(id)[key]) === JSON.stringify(value), `${id}.${key}`);
  expect('gomax-rec-515uhd', 'passthrough4k', null);
  expect('gomax-rec-525uhd', 'passthrough4k', null);
  expect('gomax-rec-515uhd', 'encodingPaths', ['ip', 'local']);
  expect('acasis-catalogue-7698373771493', 'passthroughKind', 'displayport');
  expect('acasis-catalogue-7698373771493', 'passthrough4k', null);
  expect('yuan-sc720n1-l-dp14', 'passthroughKind', 'displayport');
  expect('yuan-sc720n1-l-dp14', 'passthrough4k', 120);
  expect('yuan-sc6g0-hdmi', 'passthrough4k', null);
  expect('yuan-sc6g0-ip-uvc-v2', 'encodingPaths', ['usb', 'ip']);
  expect('yuan-sc6g0-ip-uvc-v2', 'passthroughKind', 'none');
  expect('cloneralliance-uhd-halo', 'encodingPaths', ['local']);
  expect('cloneralliance-uhd-halo', 'hdrCapture', 'no');
  expect('velocap-u600', 'encodingPaths', ['local']);
  expect('velocap-x-superpro', 'hdcp', ['unknown']);
  expect('zowietek-zowiebox-pro', 'encodingPaths', ['ip', 'local']);
  expect('zowietek-zowiebox-pro', 'uvc', true);
  expect('zowietek-zowierec', 'hdrCapture', 'no');
  expect('ezcap-350-hd-pvr-pro', 'encodingPaths', ['usb', 'ip', 'local']);
  expect('ezcap-350-hd-pvr-pro', 'h265', false);
  expect('elgato-4k60-s-plus', 'encodingPaths', ['usb', 'local']);
  expect('elgato-4k60-s-plus', 'hostOS', ['windows']);
  expect('sparkle-ej525dx', 'encodingPaths', ['silicon']);
  expect('sparkle-ej525dx', 'h264', false);
  expect('sparkle-ej525dx', 'h265', false);
  expect('thxtek-ej52x-design-lead', 'encodingPaths', ['silicon']);
  expect('thxtek-ej52x-design-lead', 'h264', false);
  expect('thxtek-ej52x-design-lead', 'h265', false);
  expect('ezcap-360', 'hdrCapture', 'unknown');
  expect('ezcap-364', 'hdrCapture', 'unknown');
  expect('gomax-pcie-502mjz', 'h264', false);
  expect('siig-ce-h25111-s1', 'h264', false);
  expect('acasis-vc-007pro', 'h264', false);
  expect('elgato-4k-x', 'passthrough4k', 144);
  expect('elgato-4k-s', 'passthrough4k', 60);
  expect('magewell-usb-hdmi-4k-pro', 'passthrough4k', 60);
  expect('avermedia-gc553', 'passthrough4k', 60);
  expect('ezcap-364', 'passthrough4k', 144);
  expect('hdfury-vrroom', 'hdcp', ['unknown']);
  expect('rgblink-msp331u-gen2', 'hdcp', ['unknown']);
  expect('cloneralliance-flint-4kp', 'hdcp', ['positive', 'blocked', 'mixed', 'forum']);
  expect('hagibis-uhc07p', 'hdcp', ['positive', 'blocked', 'mixed', 'forum']);
  for (const d of devices) {
    const before = JSON.stringify(d), result = deriveFacets(d);
    check(before === JSON.stringify(d), `${d.id}: original record immutable`);
    check(Object.keys(result).filter(k => k !== 'reasons').every(k => typeof result.reasons[k] === 'string' && result.reasons[k].length > 0), `${d.id}: all facets explained`);
    check(!result.encodingPaths.includes('usb') || result.h264 || result.h265, `${d.id}: encoded USB implies codec claim`);
    check(result.passthrough4k === null || [24, 25, 30, 50, 60, 100, 120, 144, 165, 240].includes(result.passthrough4k), `${d.id}: plausible separated 4K frame rate`);
  }
  return count;
}

const canonical = (await loadCatalogue('data')).data;
test('conservative facet adversarial fixtures', () => { runFacetSelfChecks(); });
test('canonical facet audit and immutability', () => { runCanonicalFacetChecks(canonical.devices); });

test('P010 alone never creates an HDR capture claim',()=>{for(const id of ['ezcap-401','ezcap-406','ezcap-364']){const d=canonical.devices.find((d:ResearchDevice)=>d.id===id);if(deriveFacets(d!).hdrCapture!=='unknown')throw new Error('P010 HDR false positive '+id)}});
