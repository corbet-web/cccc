// Performance probe for the explorer: drives an existing headless Chromium over CDP.
//
//   chromium --headless=new --remote-debugging-port=9340 --user-data-dir=$(mktemp -d) &
//   deno task preview &        # serves the production build on :4173
//   deno task perf             # or: deno task perf -- --runs=5 --profile=phone
//
// Profiles: "phone" (390 px wide, 4x CPU throttle) and "desktop" (1440 px, no throttle). Each run opens a
// fresh tab with the HTTP cache disabled and reports the numbers of the explorer performance budget in
// docs/v2.md: time to first result rows, time until the full list is interactive, DOM nodes, long tasks and
// the main-thread cost of a search keystroke.
import assert from 'node:assert/strict';

const endpoint = process.env.CCCC_CDP ?? 'http://127.0.0.1:9340';
const pageURL = process.env.CCCC_PREVIEW ?? 'http://127.0.0.1:4173/';
const args = new Map(process.argv.slice(2).filter(arg => arg.startsWith('--')).map(arg => {const [key, value = 'true'] = arg.slice(2).split('='); return [key, value] as const;}));
const runs = Number(args.get('runs') ?? 3);
const only = args.get('profile');
const json = args.has('json');
/** Network profile applied on top of the CPU throttle: "none" (local loopback) or "4g" (150 ms RTT, 1.6 Mbit/s). */
const network = args.get('network') ?? 'none';
const profiles: Record<string, {width: number; height: number; mobile: boolean; cpu: number}> = {
  phone: {width: 390, height: 844, mobile: true, cpu: 4},
  desktop: {width: 1440, height: 900, mobile: false, cpu: 1},
};
const searchTerm = args.get('search') ?? 'usb capture';

interface Session {call: (method: string, params?: Record<string, unknown>) => Promise<any>; evaluate: <T = unknown>(expression: string) => Promise<T>; close: () => Promise<void>}
async function open(): Promise<Session> {
  const target = await (await fetch(endpoint + '/json/new?' + encodeURIComponent('about:blank'), {method: 'PUT'})).json();
  const ws = new WebSocket(String(target.webSocketDebuggerUrl).replace(/^ws:\/\/[^/]+/, 'ws://' + new URL(endpoint).host));
  await new Promise<void>((resolve, reject) => {ws.onopen = () => resolve(); ws.onerror = reject;});
  let seq = 0;
  const pending = new Map<number, {resolve: (value: any) => void; reject: (reason: unknown) => void}>();
  ws.onmessage = message => {
    const m = JSON.parse(String(message.data));
    if (m.id && pending.has(m.id)) {const p = pending.get(m.id)!; pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);}
  };
  const call = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((resolve, reject) => {
    const id = ++seq; pending.set(id, {resolve, reject});
    setTimeout(() => {if (pending.delete(id)) reject(new Error(`CDP timeout: ${method}`));}, 60_000);
    ws.send(JSON.stringify({id, method, params}));
  });
  const evaluate = async <T>(expression: string): Promise<T> => {
    const r = await call('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value as T;
  };
  return {call, evaluate, close: async () => {ws.close(); await fetch(endpoint + '/json/close/' + target.id);}};
}

/** Installed before any page script runs, so parse-time DOM and long tasks are observed. */
const probe = `(() => {
  const t = window.__perf = {long: [], rows: null, ready: null, fcp: null, mutation: null, input: null, cls: 0, events: []};
  try {new PerformanceObserver(list => {for (const e of list.getEntries()) t.long.push(e.duration);}).observe({type: 'longtask', buffered: true});} catch {}
  try {new PerformanceObserver(list => {for (const e of list.getEntries()) if (e.name === 'first-contentful-paint') t.fcp = e.startTime;}).observe({type: 'paint', buffered: true});} catch {}
  try {new PerformanceObserver(list => {for (const e of list.getEntries()) if (!e.hadRecentInput) t.cls += e.value;}).observe({type: 'layout-shift', buffered: true});} catch {}
  try {new PerformanceObserver(list => {for (const e of list.getEntries()) if (e.name === 'input') t.events.push(e.duration);}).observe({type: 'event', durationThreshold: 16, buffered: true});} catch {}
  const check = () => {
    // Rows count as visible after the frame that follows their insertion has been produced.
    if (t.rows === null && !t.pending) {
      const row = document.querySelector('#results [data-id]');
      if (row && row.getClientRects().length) {t.pending = true; requestAnimationFrame(() => requestAnimationFrame(() => {t.rows = performance.now();}));}
    }
    if (t.ready === null) {const count = document.getElementById('resultCount'); if (count && /\\d+ of \\d+ records/.test(count.textContent || '')) t.ready = performance.now();}
  };
  new MutationObserver(check).observe(document, {childList: true, subtree: true, characterData: true});
  addEventListener('input', () => {t.input = performance.now(); t.mutation = null;}, true);
  const watch = () => {
    const results = document.getElementById('results');
    if (!results) return requestAnimationFrame(watch);
    new MutationObserver(() => {if (t.input !== null && t.mutation === null) t.mutation = performance.now();}).observe(results, {childList: true, subtree: true});
  };
  watch();
})()`;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** Main-thread CPU time in ms: unlike wall-clock timings it does not grow when the machine is busy. */
async function threadMs(session: Session): Promise<number> {
  const {metrics} = await session.call('Performance.getMetrics');
  return metrics.find((metric: {name: string}) => metric.name === 'ThreadTime').value * 1000;
}
async function taskSeconds(session: Session): Promise<number> {
  const {metrics} = await session.call('Performance.getMetrics');
  return metrics.find((metric: {name: string}) => metric.name === 'TaskDuration').value;
}
interface Sample {cpuRows: number; cpu: number; echo: number[]; cls: number; rows: number; ready: number; fcp: number; nodes: number; renderedRows: number; longest: number; longTotal: number; longCount: number; keyBusy: number[]; keyLatency: number[]}
async function measure(name: string): Promise<Sample> {
  const profile = profiles[name], session = await open();
  try {
    await session.call('Page.enable'); await session.call('Runtime.enable'); await session.call('Performance.enable');
    await session.call('Network.enable'); await session.call('Network.setCacheDisabled', {cacheDisabled: true});
    await session.call('Emulation.setDeviceMetricsOverride', {width: profile.width, height: profile.height, deviceScaleFactor: profile.mobile ? 2 : 1, mobile: profile.mobile});
    await session.call('Emulation.setCPUThrottlingRate', {rate: profile.cpu});
    if (network === '4g') await session.call('Network.emulateNetworkConditions', {offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8});
    await session.call('Page.addScriptToEvaluateOnNewDocument', {source: probe});
    await session.call('Page.navigate', {url: pageURL});
    let cpuRows = NaN;
    for (let waited = 0; waited < 60_000; waited += 15) {
      if (await session.evaluate<boolean>('window.__perf?.rows != null')) {cpuRows = await threadMs(session); break;}
      await sleep(15);
    }
    // Wait for the full list: the count line reads "N of M records" once the index is searchable.
    for (let waited = 0; ; waited += 50) {
      if (await session.evaluate<boolean>('window.__perf?.ready != null')) break;
      assert(waited < 60_000, `${name}: the result list never became ready`);
      await sleep(50);
    }
    await sleep(800);
    const cpu = await threadMs(session);
    const load = await session.evaluate<{cls: number; rows: number; ready: number; fcp: number; long: number[]; nodes: number; rendered: number}>(`({cls: __perf.cls, rows: __perf.rows ?? -1, ready: __perf.ready, fcp: __perf.fcp ?? -1, long: __perf.long, nodes: document.getElementsByTagName('*').length, rendered: document.querySelectorAll('#results [data-id]').length})`);
    // Search keystrokes: input event to first list mutation, and the main-thread time the whole update costs.
    await session.call('Emulation.setCPUThrottlingRate', {rate: profile.cpu});
    // A missing search box means the page did not render (for example an error page), not a slow page.
    assert(await session.evaluate<boolean>(`!!document.getElementById('search')`), `${name}: the page did not render the explorer (${await session.evaluate<string>('document.body.innerText.slice(0, 80)')})`);
    await session.evaluate(`document.getElementById('search').scrollIntoView({block: 'center'}); document.getElementById('search').focus(); 0`);
    const keyBusy: number[] = [], keyLatency: number[] = [];
    for (const ch of searchTerm) {
      await sleep(300);
      const before = await taskSeconds(session);
      await session.call('Input.dispatchKeyEvent', {type: 'keyDown', text: ch, key: ch, unmodifiedText: ch});
      await session.call('Input.dispatchKeyEvent', {type: 'keyUp', key: ch});
      await sleep(900);
      const busy = (await taskSeconds(session) - before) * 1000;
      const times = await session.evaluate<{input: number; mutation: number | null}>('({input: __perf.input, mutation: __perf.mutation})');
      keyBusy.push(busy);
      if (times.mutation !== null) keyLatency.push(times.mutation - times.input);
    }
    const echo = await session.evaluate<number[]>('__perf.events');
    const long = load.long;
    return {cpuRows, cpu, echo, cls: load.cls, rows: load.rows, ready: load.ready, fcp: load.fcp, nodes: load.nodes, renderedRows: load.rendered,
      longest: Math.max(0, ...long), longTotal: long.reduce((sum, value) => sum + value, 0), longCount: long.length, keyBusy, keyLatency};
  } finally {await session.close();}
}
const median = (values: number[]) => values.length ? [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)] : NaN;
const fmt = (value: number, unit = 'ms') => Number.isFinite(value) ? `${Math.round(value)} ${unit}` : 'n/a';

const report: Record<string, unknown> = {};
for (const name of Object.keys(profiles)) {
  if (only && only !== name) continue;
  const samples: Sample[] = [];
  for (let i = 0; i < runs; i++) samples.push(await measure(name));
  const pick = (get: (s: Sample) => number) => median(samples.map(get));
  const echoes = samples.flatMap(s => s.echo), keys = samples.flatMap(s => s.keyBusy), latencies = samples.flatMap(s => s.keyLatency);
  const row = {
    profile: name, runs, url: pageURL, network,
    timeToRowsMs: pick(s => s.rows), firstContentfulPaintMs: pick(s => s.fcp), timeToFullListMs: pick(s => s.ready),
    mainThreadCpuToRowsMs: pick(s => s.cpuRows), mainThreadCpuMs: pick(s => s.cpu), layoutShift: pick(s => s.cls), domNodes: pick(s => s.nodes), renderedRows: pick(s => s.renderedRows),
    longestTaskMs: pick(s => s.longest), longTasks: pick(s => s.longCount), longTaskTotalMs: pick(s => s.longTotal),
    keystrokeEchoMedianMs: median(echoes), keystrokeEchoSlow: echoes.length, keystrokeMainThreadMedianMs: median(keys), keystrokeMainThreadMaxMs: Math.max(...keys), keystrokeToListMedianMs: median(latencies), keystrokeSamples: latencies.length,
  };
  report[name] = row;
  if (!json) {
    console.log(`\n${name} (${profiles[name].width}px, ${profiles[name].cpu}x CPU${network === '4g' ? ', 4g' : ''}; median of ${runs})`);
    console.log(`  time to first result rows   ${fmt(row.timeToRowsMs)}   (rows in a produced frame; FCP ${fmt(row.firstContentfulPaintMs)})`);
    console.log(`  time to full list ready     ${fmt(row.timeToFullListMs)}`);
    console.log(`  main-thread CPU time        ${fmt(row.mainThreadCpuToRowsMs)} until rows are painted, ${fmt(row.mainThreadCpuMs)} until 0.8 s after the list is ready (CPU time, so a busy machine does not inflate it)`);
    console.log(`  DOM nodes / rows in DOM     ${row.domNodes} / ${row.renderedRows}`);
    console.log(`  cumulative layout shift     ${row.layoutShift.toFixed(3)}`);
    console.log(`  long tasks                  ${row.longTasks} (longest ${fmt(row.longestTaskMs)}, total ${fmt(row.longTaskTotalMs)})`);
    console.log(`  keystroke to next paint     median ${fmt(row.keystrokeEchoMedianMs)} over ${row.keystrokeEchoSlow} slow (>16 ms) input events of ${runs * [...searchTerm].length} (Event Timing)`);
    console.log(`  keystroke main-thread cost  median ${fmt(row.keystrokeMainThreadMedianMs)}, max ${fmt(row.keystrokeMainThreadMaxMs)} (all tasks until 900 ms after the key)`);
    console.log(`  keystroke to list update    median ${fmt(row.keystrokeToListMedianMs)} over ${row.keystrokeSamples} updates`);
  }
}
if (json) console.log(JSON.stringify(report, null, 2));
