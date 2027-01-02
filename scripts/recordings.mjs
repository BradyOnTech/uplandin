/**
 * Read the performance recordings players have sent (worker/index.ts).
 *   npm run recordings              the newest twenty
 *   npm run recordings -- <id>      one, in words, saved whole under output/recordings/
 * Uses this machine's Cloudflare sign-in: recordings cannot be read from the site.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const kv = (...args) => execFileSync(process.execPath, [resolve(root, 'node_modules/wrangler/bin/wrangler.js'), 'kv', 'key', ...args, '--binding', 'RECORDINGS', '--remote'],
  { cwd: root, encoding: 'utf8', maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'inherit'] });
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** A speed test: each thing taken away, and how much shorter the frame was without it. */
function describeTimings(report) {
  const plain = report.timings.filter(([id]) => id === 'as played');
  // The untouched picture, as it was at that moment: between the nearest two.
  const plainAt = at => { const before = plain.filter(row => row[1] <= at).at(-1) ?? plain[0], after = plain.find(row => row[1] >= at) ?? plain.at(-1);
    return before === after ? before[3] : before[3] + (after[3] - before[3]) * (at - before[1]) / (after[1] - before[1]); };
  const tried = new Map();
  for (const [id, at, frames, mean] of report.timings) if (id !== 'as played' && frames) tried.set(id, [...(tried.get(id) ?? []), [mean, mean - plainAt(at)]]);
  const average = (rows, i) => rows.reduce((sum, row) => sum + row[i], 0) / rows.length;
  return [
    `${report.id}  SPEED TEST part ${report.part} · ${report.area} · ${report.quality} · edges ${report.smoothEdges ? 'smoothed' : 'not smoothed'} · build ${report.build}`,
    `${report.device.chip} · drawn ${report.device.picture.width}×${report.device.picture.height} at the start · ${report.device.picture.calls} draws · ${Math.round(report.device.picture.triangles / 1000)}k triangles · stood at ${report.stood.map(n => n.toFixed(1)).join(', ')}`,
    `as played, in order (ms): ${plain.map(([, at, , mean]) => `${mean} at ${at.toFixed(0)} s`).join(' · ')}`,
    '', 'taken away: frame without it (ms), difference (ms), each time', ...[...tried].sort((a, b) => average(a[1], 1) - average(b[1], 1))
      .map(([id, rows]) => `${average(rows, 0).toFixed(1).padStart(6)}  ${average(rows, 1).toFixed(1).padStart(6)}  ${id}  (${rows.map(row => row[1].toFixed(1)).join(', ')})`),
    '', `layers: ${report.layerColumns.join(', ')}`, ...report.layers.filter(row => row[1] > 0).slice(0, 20).map(row => row.join('  ')),
  ].join('\n');
}

/** One recording in a page of words. */
export function describe(report) {
  if (report.timings) return describeTimings(report);
  const at = name => report.columns.indexOf(name), rows = report.rows;
  const { upToMs, counts } = report.frameLengths, total = Math.max(1, counts.reduce((a, b) => a + b, 0));
  const lines = [
    `${report.id}  ${report.area} · ${report.quality} · ${report.timeOfDay} · ${report.controls} · build ${report.build} · ${report.ended}`,
    `${report.device.agent}`,
    `${report.device.chip} · screen ${report.device.screen.width}×${report.device.screen.height} at ${report.device.screen.dpr} · drawn ${report.device.picture.width}×${report.device.picture.height} · ${report.device.installed ? 'Home Screen app' : 'browser'} · ready after ${(report.readyAtMs / 1000).toFixed(1)} s`,
    `${clock(report.seconds)} played · ${report.fps} fps · ${report.freezeCount} freezes over 50 ms`,
    `frame lengths: ${counts.map((n, i) => `${i < upToMs.length ? `≤${upToMs[i]}` : `>${upToMs.at(-1)}`} ${(n * 100 / total).toFixed(1)}%`).join(' · ')}`,
    '', 'every ten seconds: time, fps, slowest ms, game ms (steps+updates), drawing ms, sharpness, draws, triangles, textures, programs',
  ];
  for (let i = 0; i < rows.length; i += 10) {
    const part = rows.slice(i, i + 10), mean = name => part.reduce((sum, row) => sum + row[at(name)], 0) / part.length, last = part.at(-1);
    const span = last[0] - (i ? rows[i - 1][0] : 0);
    lines.push(`${clock(last[0]).padStart(5)}  ${(part.reduce((sum, row) => sum + row[at('frames')], 0) / Math.max(.1, span)).toFixed(0).padStart(3)} fps  ${String(Math.max(...part.map(row => row[at('worstMs')]))).padStart(4)}  ${(mean('fixedMs') + mean('updateMs')).toFixed(1).padStart(5)}  ${mean('drawMs').toFixed(1).padStart(5)}  ${Math.round(last[at('scale')] * 100)}%${last[at('thirty')] ? ' (held to 30)' : ''}  ${Math.round(mean('calls'))}  ${Math.round(mean('kTriangles'))}k  ${last[at('textures')]}  ${last[at('programs')]}`);
  }
  if (report.freezes.length) lines.push('', `freezes: ${report.freezeColumns.join(', ')}`, ...report.freezes.slice(0, 40).map(row => row.join('  ')));
  if (report.systems?.length) lines.push('', 'parts of the game: mean ms a frame, worst ms', ...report.systems.slice(0, 12).map(([id, mean, worst]) => `${id}  ${mean}  ${worst}`));
  const last = report.details?.at(-1);
  if (last) {
    const named = rows => rows.map(([index, ...counts]) => [report.layers[index], ...counts]);
    lines.push('', `layers at ${clock(last.t)} (looking took ${last.tookMs} ms): ${report.layerColumns.join(', ')}`, ...named(last.rows).filter(row => row[1] > 0).slice(0, 25).map(row => row.join('  ')));
    // Made but never once switched on, all recording long.
    const shown = new Set(report.details.flatMap(detail => detail.rows.filter(row => row[2] > 0).map(row => row[0])));
    const never = report.layers.filter((_, index) => !shown.has(index));
    if (never.length) lines.push('', `never shown: ${never.join(' · ')}`);
  }
  for (const memory of report.memory ?? []) lines.push('', `graphics memory at ${clock(memory.t)}: textures ${memory.texturesMB} MB (${memory.textures}), shapes ${memory.geometryMB} MB, copies ${memory.copiesMB} MB, shadows ${memory.shadowsMB} MB`, `  largest: ${memory.largest.slice(0, 8).map(([name, mb]) => `${name} ${mb}`).join(' · ')}`);
  if (report.device.graphics) lines.push('', `graphics: ${JSON.stringify(report.device.graphics)}`);
  if (report.loading) lines.push(`loading: ${report.loading.files} files, ${report.loading.MB} MB (${report.loading.overNetworkMB} over the network) · failed: ${report.loading.failed.join(', ') || 'none'} · slowest: ${report.loading.slowest.map(([name, ms]) => `${name} ${ms} ms`).join(', ')}`);
  lines.push(`trouble: ${report.troubles?.length ? '' : 'none'}`, ...(report.troubles ?? []).map(([ms, kind, text]) => `  ${(ms / 1000).toFixed(1)} s ${kind}: ${text}`));
  lines.push('', 'events:', ...report.events.map(([t, kind, detail]) => `${clock(t)} ${kind}${detail ? ` ${detail}` : ''}`));
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const id = process.argv[2];
  if (id) {
    if (!/^\d{8}T\d{6}-[0-9a-f]{8}$/.test(id)) throw new Error('That is not a recording id.');
    const text = kv('get', `recording:${id}`), folder = resolve(root, 'output/recordings');
    const report = JSON.parse(text);
    mkdirSync(folder, { recursive: true }); writeFileSync(resolve(folder, `${id}.json`), text);
    (report.pictures ?? []).forEach(([t, url], index) => {
      const name = resolve(folder, `${id}-${index + 1}-at-${Math.round(t)}s.jpg`), packed = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(url);
      if (packed) { writeFileSync(name, Buffer.from(packed[1], 'base64')); console.log(`picture: ${name}`); }
    });
    console.log(describe(report));
  } else {
    const keys = JSON.parse(kv('list', '--prefix', 'recording:')).sort((a, b) => b.name.localeCompare(a.name));
    if (!keys.length) console.log('No recordings yet.');
    for (const { name, metadata: m = {} } of keys.slice(0, 20)) {
      console.log(`${name.slice('recording:'.length)}  ${m.area ?? '?'} · ${clock(m.seconds ?? 0)} · ${m.fps ?? '?'} fps · ${m.ended ?? '?'} · build ${m.build ?? '?'}`);
    }
  }
}
