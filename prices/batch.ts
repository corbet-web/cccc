/** Every source is nominally refreshed this often; the margin keeps a daily refresh when runs fail or are cut short. */
export const REFRESH_HOURS = 12;
/** Sources attempted per hourly run: the list spread over the refresh period, never fewer than the floor. */
export function batchQuota(total: number, refreshHours = REFRESH_HOURS, floor = 3): number {
  return Math.min(total, Math.max(floor, Math.ceil(total / refreshHours)));
}
/** A wrapping window of the stable rotation order; a position beyond the list wraps, so list changes never strand a cursor. */
export function planWindow<T>(ordered: readonly T[], position: number, quota: number): T[] {
  if (!ordered.length || quota <= 0) return [];
  const start = ((Math.trunc(position) % ordered.length) + ordered.length) % ordered.length;
  return Array.from({length: Math.min(quota, ordered.length)}, (_, index) => ordered[(start + index) % ordered.length]);
}
/** One request at a time per host with a minimum gap between request starts. */
export class HostScheduler {
  private tails = new Map<string, Promise<unknown>>();
  private last = new Map<string, number>();
  constructor(private gapMs = 1000, private sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)), private clock: () => number = () => performance.now()) {}
  run<T>(host: string, task: () => Promise<T>): Promise<T> {
    const next = (this.tails.get(host) ?? Promise.resolve()).then(async () => {
      const wait = (this.last.get(host) ?? -Infinity) + this.gapMs - this.clock();
      if (wait > 0) await this.sleep(wait);
      this.last.set(host, this.clock());
      return await task();
    });
    this.tails.set(host, next.catch(() => undefined));
    return next;
  }
}
export interface WindowRun<R> {
  /** Result per window position: a value, null for a failed attempt, undefined when never started. */
  values: (R | null | undefined)[];
  /** Leading positions started and finished; only these advance the cursor. */
  attempted: number;
}
/** Dispatch the window in order over a small worker pool; a stop request leaves later positions untouched. */
export async function runWindow<S, R>(window: readonly S[], scheduler: HostScheduler, options: {concurrency: number; stop: () => boolean; host: (item: S) => string; task: (item: S) => Promise<R | null>}): Promise<WindowRun<R>> {
  const values: (R | null | undefined)[] = new Array(window.length).fill(undefined);
  let next = 0;
  const worker = async () => {
    while (next < window.length && !options.stop()) {
      const index = next++, item = window[index];
      values[index] = await scheduler.run(options.host(item), async () => options.stop() ? undefined : await options.task(item));
    }
  };
  await Promise.all(Array.from({length: Math.max(1, Math.min(options.concurrency, window.length))}, worker));
  const first = values.indexOf(undefined);
  return {values, attempted: first < 0 ? window.length : first};
}
