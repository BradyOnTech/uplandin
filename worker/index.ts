/**
 * The small part of the game's site that is not a file: somewhere for a
 * performance recording to go (src/three/playReports.ts). Recordings can be
 * left here but not read here; they are read with the owner's own Cloudflare
 * sign-in (scripts/recordings.mjs), and each goes by itself after ninety days.
 */
export interface Store { put(key: string, value: string, options: { expirationTtl: number; metadata: Record<string, unknown> }): Promise<void> }
export interface Env {
  RECORDINGS: Store;
  RECORDING_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  ASSETS: { fetch(request: Request): Promise<Response> };
}

/** Ten minutes of play is about 150 KB, and its six pictures up to 500. */
export const MOST_BYTES = 1536 * 1024;
export const KEPT_SECONDS = 90 * 24 * 60 * 60;
const ID = /^\d{8}T\d{6}-[0-9a-f]{8}$/;

const answer = (status: number, message: string) => new Response(JSON.stringify({ message }), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

/** The body as text, or null once it runs past `most` bytes. A sender's own
 * word for the length is not relied on. */
async function textUpTo(request: Request, most: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > most) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let size = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > most) { await reader.cancel(); return null; }
    text += decoder.decode(value, { stream: true });
  }
}

const words = (value: unknown, most = 60) => typeof value === 'string' ? value.slice(0, most) : null;

async function receive(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return answer(405, 'Recordings are sent with POST.');
  // Only the game's own pages.
  if (request.headers.get('origin') !== new URL(request.url).origin) return answer(403, 'Not from the game.');
  const from = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (env.RECORDING_LIMIT && !(await env.RECORDING_LIMIT.limit({ key: from })).success) return answer(429, 'Too many at once.');
  const text = await textUpTo(request, MOST_BYTES);
  if (text === null) return answer(413, 'Too large.');
  let report: Record<string, unknown> | null;
  try { report = JSON.parse(text) as Record<string, unknown> | null; } catch { return answer(400, 'Not a recording.'); }
  if (!report || report.schema !== 'uplandin-recording-v1' || typeof report.id !== 'string' || !ID.test(report.id) || !Array.isArray(report.rows)) {
    return answer(400, 'Not a recording.');
  }
  const seconds = Number(report.seconds), fps = Number(report.fps);
  await env.RECORDINGS.put(`recording:${report.id}`, text, {
    expirationTtl: KEPT_SECONDS,
    metadata: {
      area: words(report.area), build: words(report.build), ended: words(report.ended),
      seconds: Number.isFinite(seconds) ? Math.round(seconds) : null, fps: Number.isFinite(fps) ? fps : null,
    },
  });
  return answer(200, 'Saved.');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === '/api/recordings') {
      try { return await receive(request, env); } catch { return answer(503, 'Could not be saved just now.'); }
    }
    return env.ASSETS.fetch(request);
  },
};
