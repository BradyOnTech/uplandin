/**
 * The last few things that went wrong, kept in case the player records how
 * the game is running (playRecording.ts): a model that would not load says so
 * only in the browser's console, which a phone does not show. Nothing leaves
 * the device unless a recording is sent.
 */
const MOST = 30;
const kept: [number, string, string][] = [];
let watching = false;

const words = (value: unknown): string => value instanceof Error ? `${value.name}: ${value.message}`
  : typeof value === 'string' ? value : (() => { try { return JSON.stringify(value) ?? String(value); } catch { return String(value); } })();

export function noteTrouble(kind: string, ...details: unknown[]): void {
  const text = details.map(words).join(' ').replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 240), last = kept[kept.length - 1];
  // The same thing every frame is one thing.
  if (last && last[1] === kind && last[2] === text) return;
  kept.push([Math.round(performance.now()), kind, text]);
  if (kept.length > MOST) kept.splice(MOST / 2, 1);
}

export function watchForTrouble(target: Window = window, out: Console = console): void {
  if (watching) return;
  watching = true;
  for (const kind of ['warn', 'error'] as const) {
    const say = out[kind].bind(out);
    out[kind] = (...details: unknown[]) => { noteTrouble(kind, ...details); say(...details); };
  }
  target.addEventListener('error', event => noteTrouble('uncaught', event.message));
  target.addEventListener('unhandledrejection', event => noteTrouble('unhandled', event.reason));
}

/** [ms since the page opened, kind, what it said], oldest first. */
export const troubles = (): [number, string, string][] => kept.map(entry => [...entry]);

type Loaded = Pick<PerformanceResourceTiming, 'name' | 'duration' | 'transferSize' | 'decodedBodySize'> & { responseStatus?: number };
/** What the page fetched: how much, what failed, and what was slowest. */
export function loadDetail(entries: Loaded[] = performance.getEntriesByType('resource') as PerformanceResourceTiming[]) {
  const file = (url: string) => url.split(/[?#]/)[0].split('/').slice(-2).join('/').slice(-70);
  return {
    files: entries.length, MB: Number((entries.reduce((sum, entry) => sum + (entry.decodedBodySize || 0), 0) / 1048576).toFixed(1)),
    overNetworkMB: Number((entries.reduce((sum, entry) => sum + (entry.transferSize || 0), 0) / 1048576).toFixed(1)),
    failed: entries.filter(entry => (entry.responseStatus ?? 200) >= 400).slice(0, 20).map(entry => `${entry.responseStatus} ${file(entry.name)}`),
    slowest: [...entries].sort((a, b) => b.duration - a.duration).slice(0, 6).map(entry => [file(entry.name), Math.round(entry.duration)] as [string, number]),
  };
}
