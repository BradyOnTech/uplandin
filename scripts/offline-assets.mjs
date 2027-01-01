import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Shell pages and install metadata that every offline 3D visit can open. */
const SHELLS = [
  'index.html', 'home3d.html', 'index3d.html', 'prepare3d.html', 'training3d.html', 'shotguns3d.html',
  'manifest.webmanifest', 'manifest3d.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
];

/** Terrain and sky textures loaded by the four core grounds. */
const RUNTIME_TEXTURES = [
  'textures/terrain/prairie-painted.webp',
  'textures/terrain/sharptail-sward-v2.webp',
  'textures/terrain/sharptail-granite-v1.webp',
  'textures/sky/sharptail-cloud-atlas-v1.webp',
  'textures/terrain/chukar-dry-ground.webp',
  'textures/terrain/wet-alder-painted.webp',
];

function walkFiles(directory, pattern) {
  if (!existsSync(directory)) return [];
  const out = [];
  const visit = (current, prefix) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(join(current, entry.name), relative);
      else if (entry.isFile() && pattern.test(entry.name)) out.push(relative);
    }
  };
  visit(directory, '');
  return out.sort();
}

/**
 * The complete runtime asset set for the installed 3D game. Public files are
 * derived from the asset folders the four core grounds load, so new menu art
 * or kit GLBs cannot silently fall out of the offline manifest. Large
 * prototype/unused model folders and visited-only 2D artwork stay out.
 */
export function offlineRuntimeAssets(publicDir, bundleFiles = []) {
  const root = resolve(publicDir);
  const menuArt = walkFiles(join(root, 'art/menus3d'), /\.webp$/i).map(file => `art/menus3d/${file}`);
  const kitFiles = kit => walkFiles(join(root, 'models', kit), /\.(glb|json)$/i).map(file => `models/${kit}/${file}`);
  const quailKit = kitFiles('quail-kit');
  const woodyKit = kitFiles('woody-kit');
  const woodyManifestPath = join(root, 'models/woody-kit/manifest.json');
  if (existsSync(woodyManifestPath)) {
    const manifest = JSON.parse(readFileSync(woodyManifestPath, 'utf8'));
    if (!Array.isArray(manifest.assets)) throw new Error('Woody kit manifest has no assets list');
    const present = new Set(woodyKit.filter(file => file.endsWith('.glb')).map(file => file.slice('models/woody-kit/'.length, -4)));
    for (const asset of manifest.assets) {
      if (typeof asset.id !== 'string' || !present.has(asset.id)) {
        throw new Error(`Woody kit manifest is missing ${asset.id}.glb from public/models/woody-kit`);
      }
    }
  }
  const files = [
    ...SHELLS,
    ...menuArt,
    ...RUNTIME_TEXTURES,
    ...bundleFiles.filter(file => /\.(js|css|bin|woff2)$/.test(file)).map(file => file.split(sep).join('/')),
    ...quailKit,
    ...woodyKit,
  ];
  return [...new Set(files)];
}

/** Authoring leftovers that Vite copies from public/ but should never ship. */
const AUTHORING_LEFTOVER = /^(?:\.DS_Store|.*\.blend\d*)$/i;

/** Mirrors Vite's resolveEmptyOutDir for the resolved build config. */
export function outputWillBeEmptied({ emptyOutDir, root, outDir }) {
  if (emptyOutDir === true) return true;
  if (emptyOutDir === false) return false;
  const projectRoot = resolve(root), output = resolve(projectRoot, outDir);
  const prefix = projectRoot.endsWith(sep) ? projectRoot : `${projectRoot}${sep}`;
  return output.startsWith(prefix);
}

function safeRealDirectory(path) {
  const resolvedPath = resolve(path);
  try {
    const info = lstatSync(resolvedPath);
    if (!info.isDirectory() || info.isSymbolicLink()) return null;
    return realpathSync(resolvedPath);
  } catch {
    return null;
  }
}

/** Regular file only: every component must be a real non-symlink directory/file. */
function safeFileUnder(root, relativePath) {
  const parts = relativePath.split('/');
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..')) return null;
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = join(current, parts[i]);
    let info;
    try { info = lstatSync(current); } catch { return null; }
    if (info.isSymbolicLink()) return null;
    if (i === parts.length - 1) {
      if (!info.isFile()) return null;
    } else if (!info.isDirectory()) return null;
  }
  return current;
}

/**
 * Remove only copies of authoring leftovers that exist in this project's
 * public/ and were copied byte-for-byte into a freshly emptied, distinct
 * build output. Never walks output directories, never follows symlinks and
 * never removes unmatched or pre-existing user files.
 */
export function pruneCopiedAuthoringLeftovers({ projectRoot, publicDir, directory, emptiesOutput }) {
  const result = { files: [], bytes: 0 };
  if (!emptiesOutput || !publicDir) return result;
  const project = safeRealDirectory(projectRoot);
  const source = safeRealDirectory(publicDir);
  const output = safeRealDirectory(directory);
  if (!project || !source || !output) return result;
  if (output === project || output === source) return result;
  if (project.startsWith(`${output}${sep}`)) return result;
  if (output.startsWith(`${source}${sep}`) || source.startsWith(`${output}${sep}`)) return result;
  const relativeToProject = relative(project, output);
  if (relativeToProject && !relativeToProject.startsWith('..') && !isAbsolute(relativeToProject)) {
    const top = relativeToProject.split(sep)[0];
    if (['src', 'public', 'scripts', 'test', 'tools3d', 'assets', 'node_modules', '.git'].includes(top)) return result;
  }
  for (const file of walkFiles(source, AUTHORING_LEFTOVER)) {
    const sourceFile = safeFileUnder(source, file);
    const targetFile = safeFileUnder(output, file);
    if (!sourceFile || !targetFile) continue;
    let sourceBytes, targetBytes;
    try {
      sourceBytes = readFileSync(sourceFile);
      targetBytes = readFileSync(targetFile);
    } catch {
      continue;
    }
    if (!sourceBytes.equals(targetBytes)) continue;
    try {
      unlinkSync(targetFile);
    } catch {
      continue;
    }
    result.files.push(file);
    result.bytes += targetBytes.length;
  }
  return result;
}

/** Write the versioned manifest and worker for a completed Vite output directory. */
export function writeOfflinePrecache({ root, directory, bundleFiles = [] }) {
  const projectRoot = resolve(root), output = resolve(directory);
  const files = offlineRuntimeAssets(resolve(projectRoot, 'public'), bundleFiles);
  const workerSource = readFileSync(resolve(projectRoot, 'public/sw.js'), 'utf8');
  // Worker-only fixes need their own cache too; failed staging must never
  // remove an active build that happened to have identical game assets.
  const hash = createHash('sha256').update(workerSource);
  for (const file of files) {
    const path = resolve(output, file);
    if (!path.startsWith(`${output}${sep}`)) throw new Error(`Offline asset escapes output directory: ${file}`);
    hash.update(file).update(readFileSync(path));
  }
  const build = hash.digest('hex').slice(0, 16);
  writeFileSync(resolve(output, 'precache.json'), JSON.stringify({ build, files }));
  const worker = workerSource.replace('__BUILD_ID__', build);
  writeFileSync(resolve(output, 'sw.js'), worker);
  return { build, files };
}
