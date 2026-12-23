#!/usr/bin/env node
/**
 * Free the disk space old test runs leave in output/.
 *
 *   node tools3d/clean-output.mjs            list what would go, delete nothing
 *   node tools3d/clean-output.mjs --apply    delete it
 *   ... --keep D,H,I                         packaged candidates to keep
 *
 * Goes: screenshots and recordings from every run but the newest of each
 * check, copies of built sites, and packaged candidates not kept. Stays:
 * every script, report, log and number, the promoted package, and
 * output/implementation/verify. By default the two newest candidates are
 * kept, and D, which the sightline and offline checks compare against.
 */
import { existsSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), output = join(root, 'output');
const args = process.argv.slice(2), apply = args.includes('--apply');
const packaging = join(output, 'implementation/packaging');
const candidates = existsSync(packaging)
  ? readdirSync(packaging).flatMap(name => /^candidate-([A-Z]+)$/.exec(name)?.[1] ?? []).sort((a, b) => a.length - b.length || a.localeCompare(b)) : [];
const kept = new Set(args.includes('--keep') ? args[args.indexOf('--keep') + 1].split(',') : ['D', ...candidates.slice(-2)]);
const IMAGE = /\.(png|jpe?g|webp|gif|webm|mp4)$/i;
/** A campaign run: <check>-<candidate>-<MMDD>-<HHMM>. */
const RUN = /^(.*?)-?([A-Z]+(?:-vs-[A-Z]+)?)-(\d{4}-\d{4})$/;

const doomed = [];
let freed = 0;
const sizeOf = path => {
  const stat = lstatSync(path);
  return stat.isDirectory() ? readdirSync(path).reduce((sum, name) => sum + sizeOf(join(path, name)), 0) : stat.size;
};
const drop = path => { const size = sizeOf(path); doomed.push({ path, size }); freed += size; };

function walk(dir, fresh) {
  const names = readdirSync(dir);
  // Of the runs side by side here, the newest of each check stays whole.
  const newest = new Map();
  for (const name of names) {
    const run = RUN.exec(name);
    if (run && (newest.get(run[1]) ?? '') < run[3]) newest.set(run[1], run[3]);
  }
  for (const name of names) {
    const path = join(dir, name), stat = lstatSync(path);
    if (!stat.isDirectory()) { if (!fresh && IMAGE.test(name)) drop(path); continue; }
    if (path === join(output, 'implementation/verify')) continue;
    if (dir === packaging) {
      if (name === 'Uplandin-local') continue;
      const letter = /^candidate-([A-Z]+)$/.exec(name)?.[1];
      if (letter) { if (!kept.has(letter)) drop(path); continue; }
      if (name === 'archive-candidates' || name === 'archive-before-build' || name === 'extracted-final-qa') { drop(path); continue; }
    }
    // Any other built site is a copy: the build makes it again.
    if (existsSync(join(path, 'precache.json')) || (existsSync(join(path, 'index3d.html')) && existsSync(join(path, 'assets')))) { drop(path); continue; }
    const run = RUN.exec(name);
    walk(path, fresh || (!!run && newest.get(run[1]) === run[3]));
  }
}

if (!existsSync(output)) { console.log('No output/ folder.'); process.exit(0); }
walk(output, false);
const groups = new Map();
for (const { path, size } of doomed) {
  const group = relative(output, path).split('/').slice(0, 3).join('/');
  groups.set(group, (groups.get(group) ?? 0) + size);
}
for (const [group, size] of [...groups].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`${(size / 1e6).toFixed(0).padStart(6)} MB  ${group}`);
if (apply) for (const { path } of doomed) rmSync(path, { recursive: true, force: true });
console.log(`${apply ? 'Freed' : 'Would free'} ${(freed / 1e9).toFixed(2)} GB in ${doomed.length} files and folders. Candidates kept: ${[...kept].join(', ')}.${apply ? '' : ' Run with --apply to delete.'}`);
