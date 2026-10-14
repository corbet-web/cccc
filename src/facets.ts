/** Conservative presentation facets. Original research records are never mutated. */
export type ClaimState = 'claimed' | 'no' | 'unknown';
export type EncodingPath = 'usb' | 'ip' | 'local' | 'unspecified' | 'silicon';
export interface CaptureMode {
  width?: number | null; height?: number | null; fps?: number | null; format?: string | null;
  codec?: string | null; hdr?: boolean | null; os?: string | null;
  source_url?: string; evidence_type?: string; [key: string]: unknown;
}
export interface AttributedClaim {
  statement?: string; chipset?: string; scope?: string; status?: string;
  evidence_type?: string; source_url?: string; [key: string]: unknown;
}
export interface ResearchDevice {
  id: string; category?: string; origin?: string;
  specs?: { capture_modes?: CaptureMode[]; [key: string]: unknown };
  hdcp_claims?: AttributedClaim[]; chipset_claims?: AttributedClaim[];
  notes?: string[]; [key: string]: unknown;
}
export interface Facets {
  passthrough4k: number | null;
  passthroughKind: 'hdmi' | 'displayport' | 'none' | 'unknown';
  hdrCapture: ClaimState; hdrPassthrough: ClaimState;
  h264: boolean; h265: boolean; encodingPaths: EncodingPath[];
  raw: boolean; mjpeg: boolean; hostOS: string[]; uvc: boolean;
  vrr: ClaimState; originGroup: 'china' | 'taiwan' | 'other' | 'unknown';
  hdcp: string[]; chipset: boolean; chipsets: string[]; inputs: string[]; reasons: Record<string, string>;
}

const text = (value: unknown): string => typeof value === 'string' ? value : '';
// Research imports contain compressed spacing (e.g. "HDCPinput", "notdocumented").
const flat = (value: unknown): string => text(value).toLowerCase().replace(/[^a-z0-9]/g, '');
const clauses = (value: unknown): string[] => text(value).split(/;|\.(?!\d)/).map(s => s.trim()).filter(Boolean);
const uncertain = (s: string): boolean => /unknown|unverified|unspecified|unconfirmed|scopeunclear|scopeundefined|not(?:yet|separately|confidently|independently|explicitly)?(?:established|verified|specified|listed|documented|confirmed|provided|stated|mentioned|published|disclosed|given)|without(?:an?)?explicit|noexplicit|needsverification|requiresverification|pending|implied/.test(flat(s));
const negative = (s: string): boolean => /^(?:no|none|na|unsupported)$|doesnotsupport|notsupported|unsupported|notavailable|excluded/.test(flat(s));
const quote = (name: string, value: unknown): string => text(value) ? `${name}: “${text(value)}”.` : `${name} is not documented in this record.`;

/** Keep recorded chip/family labels intact, including alternative parts and revision caveats. */
export function chipsetLabels(device: ResearchDevice): string[] {
  return [...new Set((device.chipset_claims ?? []).map(claim => text(claim.chipset).trim())
    .filter(label => label && !/^(?:unknown|unspecified|notestablished)$/.test(flat(label))))];
}

/** A token must have its own positive clause; a negative sibling clause is ignored. */
function positive(value: unknown, token: RegExp, options: { software?: boolean } = {}): string[] {
  return clauses(value).filter(s => {
    const f = flat(s);
    if (!token.test(f)) return false;
    if (uncertain(s) && !/ratelimits(?:pending|unresolved)|frameratematrixpending|codeclimitsunresolved/.test(f)) return false;
    if (negative(s) || /(?:^|\b)no\s+(?:onboard\s+)?(?:h\.?26|hevc|avc|mjpeg|raw|uvc)/i.test(s)) return false;
    if (/no(?:onboard)?h26|noh264|noh265|nohevc|noavc|noh26x/.test(f) && /h26|hevc|avc/.test(token.source)) return false;
    if (/no(?:onboard)?(?:mjpeg|mjpg)/.test(f) && /mjpeg|mjpg/.test(token.source)) return false;
    if (/no(?:raw|uncompressed)/.test(f) && /raw|uncompressed/.test(token.source)) return false;
    if (/nouvr?c/.test(f) && /uvc/.test(token.source)) return false;
    if (options.software && /softwarecompression|hostnvenc|hostencoding|computerperforms|softwareencoding/.test(f)) return false;
    return true;
  });
}
const h264Token = /h264|avc|h26x/;
const h265Token = /h265|hevc|h26x/;
const rawToken = /uncompressed|raw|nv12|i420|yuy2|yuyv|rgb24|rgb32|bgr24|p010|p210|yv12|\byuv\b/;

function feature(value: unknown, token: RegExp): ClaimState {
  const s = text(value), f = flat(s);
  if (!s || /^(?:unknown|na|none|notspecified|notestablished)$/.test(f)) return 'unknown';
  if (/^no(?:$|per|manufacturer|support|hdr|vrr)|^(?:unsupported|notsupported)$|^(?:hdr|vrr)(?:unsupported|notsupported)$|hdrunsupported|unsupportedhdr|nohdrinput|doesnotsupporthdr/.test(f)) return 'no';
  if (uncertain(s)) {
    // Timing limitations do not negate a stated HDR mode; uncertainty in HDR scope does.
    if (/scopeunclear|scopeunconfirmed|hdrmetadat[a-z]*unverified|hdrbehaviorpending|hdrcapturenotestablished|exacthdrcapturemodesunspecified/.test(f)) return 'unknown';
    if (!/hdr10|hlg|p010|hdr.*supported|hdr.*listed|hdr.*claimed|hdr.*advertised|hdr.*stated/.test(f)) return 'unknown';
  }
  if (clauses(s).some(c => flat(c) === 'yes')) return 'claimed';
  if (positive(s, token).length) return 'claimed';
  // These are dedicated HDR/VRR fields; some records give only the mode or scope.
  if (clauses(s).some(c => !uncertain(c) && !negative(c) &&
    (/^(?:passthrough|firmwaresupport)/.test(flat(c)) || /\d{3,4}p\d{2,3}/.test(flat(c))))) return 'claimed';
  return 'unknown';
}

function loopFacet(d: ResearchDevice, reasons: Record<string, string>): Pick<Facets, 'passthrough4k' | 'passthroughKind'> {
  const s = text(d.specs?.passthrough), f = flat(s);
  let kind: Facets['passthroughKind'] = 'unknown';
  if (/nohdmi(?:loop|output)|vide[o]?outputna|^none$|^no$/.test(f)) kind = 'none';
  else if (/displayport|dp1[24]/.test(f)) kind = 'displayport';
  else if (s && !/^(?:not.*|unknown)$/.test(f) && (/hdmi|loop/.test(f) || /4k\d|2160p/.test(f) || (/passthrough/.test(f) && /hdmi/.test(flat(d.specs?.hdmi_input))))) kind = 'hdmi';
  let fps: number | null = null;
  if (kind === 'hdmi' || kind === 'displayport') {
    const valid = clauses(s).filter(c => !uncertain(c));
    const matches: number[] = [];
    for (const c of valid) {
      // Retain separators: removing “/” or spaces would turn “4K60 / 1440p” into 601 fps.
      const x = c.toLowerCase().replace(/×/g, 'x');
      for (const m of x.matchAll(/(?:4k|2160p|(?:3840|4096)\s*x\s*2160\s*p?)\s*(?:@|at)?\s*(\d{2,3})(?!\d)(?:\s*[-–—]\s*(\d{2,3})(?!\d))?/g)) {
        // Reject “4K120not listed” even where another clause establishes loopout.
        if (/^not(?:listed|established|verified|documented)/.test(flat(x.slice((m.index ?? 0) + m[0].length)))) continue;
        matches.push(Number(m[2] ?? m[1]));
      }
    }
    fps = matches.length ? Math.max(...matches) : null;
  }
  // Source describes a monitor extension, not an HDMI input's passthrough.
  if (/monitorextension|mirroring/.test(f)) fps = null;
  if (/concurrentloop.*verification/.test(f)) fps = null;
  // Source explicitly says the timing is implied, not a specified loopout mode.
  if (d.id === 'gomax-rec-515uhd' || d.id === 'gomax-rec-525uhd') fps = null;
  reasons.passthrough4k = fps === null
    ? `A specified 4K passthrough frame rate is not established. ${quote('Passthrough', s)}`
    : `The passthrough field specifies up to ${fps} fps at 4K. ${quote('Passthrough', s)}`;
  reasons.passthroughKind = kind === 'displayport' && /monitorextension|mirroring/.test(f)
    ? 'The record describes DisplayPort monitor extension/mirroring; this is not documented HDMI-input passthrough.'
    : `${kind === 'none' ? 'No loopout/output is listed' : kind === 'unknown' ? 'The output type is not established' : `The recorded output is ${kind === 'hdmi' ? 'HDMI' : 'DisplayPort'}`}. ${quote('Passthrough', s)}`;
  return { passthrough4k: fps, passthroughKind: kind };
}

function encoding(d: ResearchDevice, reasons: Record<string, string>): Pick<Facets, 'h264' | 'h265' | 'encodingPaths' | 'raw' | 'mjpeg'> {
  const s = d.specs ?? {}, modes = s.capture_modes ?? [];
  const encodedModes = modes.filter(m => !/software|hostnvenc/.test(flat(m.codec) + flat(m.format)));
  const evidence = [text(s.onboard_encoding), ...encodedModes.map(m => text(m.codec))];
  const h264 = evidence.some(e => positive(e, h264Token, { software: true }).length > 0);
  const h265 = evidence.some(e => positive(e, h265Token, { software: true }).length > 0);
  const hasH26 = h264 || h265;
  const paths = new Set<EncodingPath>();
  const siliconOnly = d.id === 'sparkle-ej525dx' || d.id === 'thxtek-ej52x-design-lead';
  const host = text(s.encoded_host_output);
  if (hasH26 && siliconOnly) paths.add('silicon');
  else if (hasH26) {
    for (const m of encodedModes) {
      if (!positive(m.codec, /h264|h265|avc|hevc|h26x/).length) continue;
      const fmt = flat(m.format);
      if (/usb|uvc/.test(fmt) && !/unspecified|notestablished/.test(fmt)) paths.add('usb');
      if (/ipstream/.test(fmt)) paths.add('ip');
      if (/standalone|storage|recordingfile/.test(fmt)) paths.add('local');
    }
    // Generic UVC and the presence of a USB connector do not prove an H26x USB stream.
    const hostClauses = clauses(host);
    const hasHostCodec = hostClauses.some(c => positive(c, /h264|h265|avc|hevc|h26x/).length > 0);
    for (const c of hostClauses) {
      const f = flat(c);
      if (uncertain(c) || negative(c)) continue;
      if ((positive(c, /h264|h265|avc|hevc|h26x/).length > 0 || /encodedusb/.test(f)) && /usb|uvc/.test(f) &&
          !/notusb|noencodedusb|nousb|usboutputnot|localrecording|standalonefiles|supportedcodecsarenotspecified/.test(f)) paths.add('usb');
      if (hasHostCodec && /\bip\b|rtsp|rtmp|srt|rtp|udp/i.test(c) && !/variantdependent|availability/.test(f)) paths.add('ip');
      if (hasHostCodec && /localfiles|localrecording|standalonefiles/.test(f)) paths.add('local');
    }
    // Hardware encoding plus affirmative local storage recording establishes the local path.
    const storage = text(s.standalone_recording);
    if (clauses(storage).some(c => !uncertain(c) && !negative(c) && /storage|sd|tf|hdd|ssd|usb|nas|record|mp4|mov|ts/i.test(c))) paths.add('local');
    // Protocol-only host descriptions can affirm IP when onboard codecs are already explicit.
    if (clauses(host).some(c => !uncertain(c) && !negative(c) && /rtsp|rtmp|\bsrt\b|rtp\/udp/i.test(c))) paths.add('ip');
    if (!paths.size) paths.add('unspecified');
  }
  const rawEvidence = [text(s.onboard_encoding), text(s.encoded_host_output), ...modes.map(m => text(m.format))];
  const raw = rawEvidence.some(e => positive(e, rawToken).length > 0);
  const mjpeg = [...rawEvidence, ...modes.map(m => text(m.codec))].some(e => positive(e, /mjpeg|mjpg/).length > 0);
  reasons.h264 = h264 ? `H.264/AVC capability is stated${siliconOnly ? ' for the silicon only; product codec delivery is unverified' : ''}. ${quote('Onboard encoding', s.onboard_encoding)}`
    : `Onboard H.264/AVC capability is not established; a software-recording codec is not counted. ${quote('Onboard encoding', s.onboard_encoding)}`;
  reasons.h265 = h265 ? `H.265/HEVC capability is stated${siliconOnly ? ' for the silicon only; product codec delivery is unverified' : ''}. ${quote('Onboard encoding', s.onboard_encoding)}`
    : `Onboard H.265/HEVC capability is not established. ${quote('Onboard encoding', s.onboard_encoding)}`;
  reasons.encodingPaths = siliconOnly && hasH26
    ? `This is a silicon capability, not a confirmed product H26x stream. ${quote('Onboard encoding', s.onboard_encoding)} ${quote('Encoded host output', host)}`
    : paths.size ? `Documented H26x paths: ${[...paths].join(', ')}. ${quote('Encoded host output', host)} ${quote('Standalone recording', s.standalone_recording)}`
      : 'No onboard H26x output path is established; generic USB/UVC support is not counted as encoded USB output.';
  reasons.raw = raw ? 'Raw/uncompressed pixel output is listed in the encoding or capture-format fields; individual resolutions/formats remain in the original modes.' : 'Raw/uncompressed output is not established in the recorded format fields.';
  reasons.mjpeg = mjpeg ? 'MJPEG/MJPG is listed in the encoding or capture-format fields; this is separate from H.264/H.265.' : 'MJPEG output is not established in the recorded format fields.';
  // Product codec checkboxes exclude silicon-only claims; the separate silicon path retains them.
  return { h264: h264 && !siliconOnly, h265: h265 && !siliconOnly, encodingPaths: ['usb', 'ip', 'local', 'unspecified', 'silicon'].filter(p => paths.has(p as EncodingPath)) as EncodingPath[], raw, mjpeg };
}

function osFacet(value: unknown): string[] {
  const tokens: [string, RegExp][] = [['linux', /linux/], ['macos', /macos|mac(?=\d|\b)|\bmac\b/], ['windows', /windows/], ['android', /android/], ['ipados', /ipados|\bipad\b/]];
  return tokens.filter(([, rx]) => clauses(value).some(c => {
    const f = flat(c);
    if (!rx.test(f) && !rx.test(c.toLowerCase())) return false;
    // OS-specific negatives must not erase other supported OSs in the same list.
    const name = rx.source.startsWith('mac') ? 'mac(?:os)?' : rx.source.startsWith('ipados') ? 'ipad(?:os)?' : rx.source;
    const osNegative = new RegExp(`(?:no|unsupported(?:on)?|notestablished|unverified|(?:doesnot|not)support(?:for)?)${name}|${name}(?:[0-9]+)?(?:notestablished|unsupported|excluded|unverified|notsupported|supportunavailable)`);
    if (osNegative.test(f)) return false;
    if (/^(?:unknown|not|unspecified)/.test(f)) return false;
    return true;
  })).map(([name]) => name);
}

function hdcpFacet(d: ResearchDevice, reasons: Record<string, string>): string[] {
  const tags = new Set<string>();
  const accepted: string[] = [];
  for (const c of d.hdcp_claims ?? []) {
    const statement = text(c.statement), f = flat(statement), status = c.status ?? 'unknown';
    const forum = /forum|hands_on|hands-on/.test(c.evidence_type ?? '') || /reddit\.com|\/discussions\//.test(c.source_url ?? '');
    if (forum) tags.add('forum');
    // Compatibility/version conversion alone is not a protected-output or capture claim.
    const removal = /bypass|strip|remov|decrypt/.test(f) && !/not.*bypass|notproof|no.*bypass/.test(f);
    const protectedCapture = /(?:protected|encrypted|hdcp).*captur|bluray.*playback|dvdplayback/.test(f) && !/notestablished|notdemonstrated|notproof|behaviorunknown|scopeunknown/.test(f);
    const related = /related|differentmodel|exactmodelrevisionunspecified/.test(f) && status === 'unknown';
    const scoped = /capture|standalone/.test(c.scope ?? '') || (c.scope === 'passthrough' && removal);
    const positiveClaim = !related && /claimed_supported|mixed/.test(status) && (removal || protectedCapture) && scoped;
    if (positiveClaim) tags.add('positive');
    const directBlock = /protected.*unsupported|protectedsourcesareunsupported|protected.*cannot|hdcpinput.*(?:error|nothing)/.test(f);
    const blockedClaim = status === 'claimed_blocked' && (scoped || directBlock);
    const mixedClaim = status === 'mixed' && scoped && (removal || protectedCapture || directBlock);
    if (mixedClaim) tags.add('mixed');
    if (blockedClaim) tags.add('blocked');
    if (positiveClaim || blockedClaim || mixedClaim) accepted.push(`${c.evidence_type ?? 'Source'} (${c.scope ?? 'unspecified'}): ${statement}`);
  }
  if (tags.has('positive') && tags.has('blocked')) tags.add('mixed');
  if (![...tags].some(t => ['positive', 'blocked', 'mixed'].includes(t))) tags.add('unknown');
  reasons.hdcp = accepted.length ? `${accepted.join(' ')} These are scoped claims/reports, not a verified result for every revision or source.`
    : 'Protected capture or unencrypted output is not established. Compliance, version conversion and related-model claims do not qualify as positive evidence.';
  return ['positive', 'blocked', 'mixed', 'forum', 'unknown'].filter(t => tags.has(t));
}

export function deriveFacets(device: ResearchDevice): Facets {
  const specs = device.specs ?? {}, reasons: Record<string, string> = {};
  const loop = loopFacet(device, reasons), enc = encoding(device, reasons);
  let hdrCapture = feature(specs.hdr_capture, /hdr|hlg/);
  if (/p010/.test(flat(specs.hdr_capture)) && !/hdr|hlg|dolby/.test(flat(specs.hdr_capture))) hdrCapture = 'unknown';
  let hdrPassthrough = feature(specs.hdr_passthrough, /hdr|dolby|hlg/);
  // Imported field groups two models; use only the named model's own part.
  if (device.id === 'ezcap-360') { hdrCapture = 'unknown'; reasons.hdrCapture = 'The shared HDR field says “360: not established”; the 364 P010 statement does not apply to this model.'; }
  else if (device.id === 'ezcap-364') { hdrCapture = 'unknown'; reasons.hdrCapture = 'The shared field assigns 1080p60 P010 to model 364. P010 establishes a pixel format, while HDR capture and metadata remain unestablished.'; }
  else reasons.hdrCapture = `${hdrCapture === 'claimed' ? 'An HDR capture capability is stated' : hdrCapture === 'no' ? 'HDR input/capture is explicitly excluded' : 'HDR capture is not established'}. ${quote('HDR capture', specs.hdr_capture)}`;
  if (hdrCapture === 'unknown' && (specs.capture_modes ?? []).some(m => m.hdr === true)) { hdrCapture = 'claimed'; reasons.hdrCapture = 'A recorded capture mode explicitly sets hdr=true; exact modes and source attribution remain unchanged.'; }
  // Only an explicit HDR word in the passthrough field can supplement a missing HDR field.
  if (hdrPassthrough === 'unknown' && !text(specs.hdr_passthrough) && positive(specs.passthrough, /hdr|dolby|hlg/).length) hdrPassthrough = 'claimed';
  reasons.hdrPassthrough = `${hdrPassthrough === 'claimed' ? 'HDR passthrough is stated' : hdrPassthrough === 'no' ? 'HDR passthrough is explicitly excluded' : 'HDR passthrough is not established'}. ${quote('HDR passthrough', specs.hdr_passthrough || specs.passthrough)}`;
  const vrr = feature(specs.vrr, /vrr|freesync|gsync/);
  reasons.vrr = `${vrr === 'claimed' ? 'VRR support is stated; recorded scope and limits still apply' : vrr === 'no' ? 'VRR support is explicitly excluded' : 'VRR support is not established'}. ${quote('VRR', specs.vrr)}`;
  const hostOS = osFacet(specs.os_support);
  reasons.hostOS = `${hostOS.length ? `Named host platforms: ${hostOS.join(', ')}` : 'No named supported host OS is established'}. ${quote('OS support', specs.os_support)} This does not imply every mode works on every OS.`;
  const uvcEvidence = [text(specs.uvc_uac), text(specs.host_interface), text(specs.os_support), ...((specs.capture_modes ?? []).map(m => text(m.format)))];
  const uvc = uvcEvidence.some(e => positive(e, /uvc/).length > 0);
  reasons.uvc = uvc ? `UVC is explicitly named in interface/OS/mode fields. ${quote('UVC/UAC', specs.uvc_uac)} UVC alone does not establish an H26x USB stream.` : 'UVC is not explicitly established; “driver-free” or a USB connector alone is insufficient.';
  const origin = text(device.origin), o = flat(origin);
  const both = /taiwan/.test(o) && /germany|japan|india|usbrand|unitedstates/.test(o);
  const originGroup: Facets['originGroup'] = /chinesecontactnumber|^corporateoriginnot|^brandmanufacturingoriginnot|^unknown$/.test(o) || !o ? 'unknown'
    : both ? 'other' : /(?:china|shenzhen|changsha|shanghai|nanjing|zhangzhou|xiamen)/.test(o) ? 'china'
      : /taiwan/.test(o) ? 'taiwan' : /unknown|notverified/.test(o) && !/usbrand|usmarketed|germany|denmark|polish/.test(o) ? 'unknown' : 'other';
  reasons.originGroup = `Origin grouping follows this record's wording, without inferring a manufacturer from nationality: “${origin || 'not documented'}”. Brand origin and manufacturing origin may differ.`;
  const hdcp = hdcpFacet(device, reasons);
  const chipsets = chipsetLabels(device), chipset = chipsets.length > 0;
  reasons.chipset = chipset ? `An attributable chip/family claim is recorded: ${(device.chipset_claims ?? []).map(c => c.chipset).filter(Boolean).join('; ')}. This does not verify every board revision or product codec exposure.` : 'No attributable chipset identification is recorded.';
  reasons.chipsets = reasons.chipset;
  const listed = Array.isArray(specs.input_interfaces) ? specs.input_interfaces.filter((i): i is string => typeof i === 'string') : null;
  const hdmiField = text(specs.hdmi_input), inputs = listed ?? (hdmiField && !/^(?:no|none|not|unknown)/i.test(hdmiField.trim()) ? ['hdmi'] : []);
  reasons.inputs = listed ? `Input interfaces listed in the record: ${listed.join(', ') || 'none'}.`
    : inputs.length ? `No input list is recorded; the HDMI input field establishes HDMI. ${quote('HDMI input', specs.hdmi_input)}` : 'No input interface is established.';
  return { ...loop, hdrCapture, hdrPassthrough, ...enc, hostOS, uvc, vrr, originGroup, hdcp, chipset, chipsets, inputs, reasons };
}

