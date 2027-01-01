/**
 * Performance recordings on their way to the server. Each is kept on the
 * device until the server says it has it, so one made with no signal, or cut
 * short because the phone shut the game down, goes the next time the game
 * opens. Nothing is kept or sent unless the player pressed record.
 */
const KEY = 'uplandin.recording.v1.';
/** More than this waiting and the oldest are let go. */
const MOST_WAITING = 5;
/** The server will never take these, however often they are sent. */
const REFUSED = new Set([400, 413]);

export interface SavedReport { id: string }
type Shelf = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
const shelf = (): Shelf | null => { try { return localStorage; } catch { return null; } };

/** The ids waiting to go, oldest first: an id begins with its time. */
export function waitingReports(storage: Shelf | null = shelf()): string[] {
  const ids: string[] = [];
  try {
    for (let i = 0; storage && i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(KEY)) ids.push(key.slice(KEY.length));
    }
  } catch { /* Nothing readable. */ }
  return ids.sort();
}

export function keepReport<T extends SavedReport>(report: T, storage: Shelf | null = shelf()): boolean {
  if (!storage) return false;
  try {
    const waiting = waitingReports(storage).filter(id => id !== report.id);
    for (const id of waiting.slice(0, Math.max(0, waiting.length - MOST_WAITING + 1))) storage.removeItem(KEY + id);
    storage.setItem(KEY + report.id, JSON.stringify(report));
    return true;
  } catch { return false; }
}

const forget = (id: string, storage: Shelf | null) => { try { storage?.removeItem(KEY + id); } catch { /* Sent again next time. */ } };

async function post(body: string, request: typeof fetch): Promise<'sent' | 'refused' | 'later'> {
  try {
    const response = await request(new URL('/api/recordings', location.href), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body,
    });
    return response.ok ? 'sent' : REFUSED.has(response.status) ? 'refused' : 'later';
  } catch { return 'later'; }
}

/** Keep one, send it, and let it go once it has arrived. */
export async function sendReport(report: SavedReport, request: typeof fetch = fetch, storage: Shelf | null = shelf()): Promise<'sent' | 'refused' | 'waiting' | 'lost'> {
  const kept = keepReport(report, storage);
  const outcome = await post(JSON.stringify(report), request);
  if (outcome !== 'later') { forget(report.id, storage); return outcome; }
  return kept ? 'waiting' : 'lost';
}

/** Send what is waiting; returns how many went. Stops at the first that cannot. */
export async function sendWaitingReports(request: typeof fetch = fetch, storage: Shelf | null = shelf()): Promise<number> {
  let sent = 0;
  for (const id of waitingReports(storage)) {
    let body: string | null = null;
    try { body = storage!.getItem(KEY + id); } catch { /* Nothing readable. */ }
    if (!body) continue;
    const outcome = await post(body, request);
    if (outcome === 'later') break;
    // A recording still being made in another window may have been saved again.
    try { if (storage!.getItem(KEY + id) === body) forget(id, storage); } catch { /* Sent again next time. */ }
    if (outcome === 'sent') sent++;
  }
  return sent;
}
