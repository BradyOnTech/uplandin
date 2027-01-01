import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { offlineRuntimeAssets, outputWillBeEmptied, pruneCopiedAuthoringLeftovers } from '../scripts/offline-assets.mjs';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const repoDir = fileURLToPath(new URL('../', import.meta.url));

describe('offline runtime asset manifest', () => {
  const built = ['assets/index-abc.js', 'assets/index-abc.css'];
  const files = offlineRuntimeAssets(publicDir, [...built, 'frame-poc.html', 'assets/ignored.txt']);

  it('includes the full woody and quail kits, menu art and runtime textures', () => {
    const woody = JSON.parse(readFileSync(join(publicDir, 'models/woody-kit/manifest.json'), 'utf8'));
    expect(woody.assets.length).toBeGreaterThan(0);
    for (const asset of woody.assets) expect(files).toContain(`models/woody-kit/${asset.id}.glb`);
    expect(files).toContain('models/woody-kit/manifest.json');
    expect(files).toEqual(expect.arrayContaining([
      'models/quail-kit/manifest.json', 'models/quail-kit/ground-prop-slab-high.glb',
      'models/quail-kit/field-tree-upright-lite.glb', 'models/quail-kit/sand-plum-tall-high.glb',
      'art/menus3d/scenes/title.webp', 'art/menus3d/dogs/gsp-smooth-liver-white.webp',
      'art/menus3d/guns/over-under.webp', 'textures/terrain/prairie-painted.webp',
      'textures/sky/sharptail-cloud-atlas-v1.webp', 'textures/terrain/chukar-dry-ground.webp',
      'textures/terrain/wet-alder-painted.webp', 'apple-touch-icon.png',
    ]));
  });

  it('keeps only built js/css assets and leaves unrelated or unused files out', () => {
    expect(files).toContain('assets/index-abc.js');
    expect(files).toContain('assets/index-abc.css');
    expect(new Set(files).size).toBe(files.length);
    for (const file of ['assets/ignored.txt', 'frame-poc.html', 'models/kenney/grass.glb',
      'models/quaternius/Bush_1.fbx', 'prototypes/blender-chukar/chukar-vertical-slice.glb',
      'art/menu/dogs/gsp.png', 'art/title-screen.png', 'textures/terrain/sharptail-sward-v1.webp']) {
      expect(files, file).not.toContain(file);
    }
  });

  it('names real project files for every non-bundle entry', () => {
    const bundles = new Set(built);
    for (const file of files) {
      if (bundles.has(file)) continue;
      expect(existsSync(join(publicDir, file)) || existsSync(join(repoDir, file)), file).toBe(true);
    }
  });

  it('covers local asset references in normal shell HTML and 3D CSS', () => {
    const shells = [
      'index.html', 'home3d.html', 'index3d.html', 'prepare3d.html', 'training3d.html', 'shotguns3d.html',
    ];
    for (const shell of shells) {
      const html = readFileSync(join(repoDir, shell), 'utf8');
      for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
        const raw = match[1];
        if (/^(?:data:|https?:|\/src\/|#)/.test(raw)) continue;
        const relative = raw.replace(/^\.?\//, '').split(/[?#]/)[0];
        expect(files, `${shell} references ${raw}`).toContain(relative);
      }
    }
    const cssFiles: string[] = [];
    const walkCss = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) walkCss(path);
        else if (entry.name.endsWith('.css')) cssFiles.push(path);
      }
    };
    walkCss(join(repoDir, 'src/three'));
    for (const path of cssFiles) {
      const css = readFileSync(path, 'utf8');
      for (const match of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
        const raw = match[1];
        if (/^(?:data:|https?:)/.test(raw)) continue;
        // Lettering is bundled beside the script that asks for it, under a name of the build's own.
        if (raw.endsWith('.woff2')) { expect(existsSync(join(path, '..', raw)), `${path} references ${raw}`).toBe(true); continue; }
        expect(files, `${path} references ${raw}`).toContain(raw.replace(/^\.?\//, '').split(/[?#]/)[0]);
      }
    }
  });

  function pruneFixture() {
    const root = mkdtempSync(join(tmpdir(), 'uplandin-prune-'));
    const source = join(root, 'public');
    const output = join(root, 'dist');
    const write = (base: string, relative: string, content: string) => {
      const path = join(base, relative);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, content);
    };
    const leftovers = {
      'nested/.DS_Store': '012',
      'prototypes/blender-chukar/slice.blend': '0123456789',
      'prototypes/blender-chukar/slice.blend1': '0123',
    };
    for (const [relative, content] of Object.entries(leftovers)) {
      write(source, relative, content);
      write(output, relative, content);
    }
    write(source, 'prototypes/blender-chukar/keep.glb', 'keep');
    write(output, 'prototypes/blender-chukar/keep.glb', 'keep');
    write(output, 'prototypes/blender-chukar/user-owned.blend', 'mine');
    write(output, 'nested/user-own.blend1', 'user');
    return {
      root, source, output, leftovers,
      cleanup: () => rmSync(root, { recursive: true, force: true }),
    };
  }

  it('removes only matching copied public leftovers from a freshly emptied distinct build folder', () => {
    const f = pruneFixture();
    try {
      const result = pruneCopiedAuthoringLeftovers({
        projectRoot: f.root, publicDir: f.source, directory: f.output, emptiesOutput: true,
      });
      expect(result.files).toEqual([
        'nested/.DS_Store',
        'prototypes/blender-chukar/slice.blend',
        'prototypes/blender-chukar/slice.blend1',
      ]);
      expect(result.bytes).toBe(17);
      for (const relative of Object.keys(f.leftovers)) {
        expect(existsSync(join(f.output, relative)), `output ${relative}`).toBe(false);
        expect(existsSync(join(f.source, relative)), `source ${relative}`).toBe(true);
      }
      expect(existsSync(join(f.output, 'prototypes/blender-chukar/keep.glb'))).toBe(true);
      expect(existsSync(join(f.output, 'prototypes/blender-chukar/user-owned.blend'))).toBe(true);
      expect(existsSync(join(f.output, 'nested/user-own.blend1'))).toBe(true);
      expect(pruneCopiedAuthoringLeftovers({
        projectRoot: f.root, publicDir: f.source, directory: f.output, emptiesOutput: true,
      })).toEqual({ files: [], bytes: 0 });
    } finally {
      f.cleanup();
    }
  });

  it('skips shared reused outputs when Vite will not empty the output directory', () => {
    const f = pruneFixture();
    try {
      expect(outputWillBeEmptied({ emptyOutDir: false, root: f.root, outDir: f.output })).toBe(false);
      expect(outputWillBeEmptied({ emptyOutDir: true, root: f.root, outDir: '/anywhere/out' })).toBe(true);
      expect(outputWillBeEmptied({ emptyOutDir: null, root: '/project', outDir: '/project/dist' })).toBe(true);
      expect(outputWillBeEmptied({ emptyOutDir: null, root: '/project', outDir: '/elsewhere/dist' })).toBe(false);
      expect(outputWillBeEmptied({ emptyOutDir: null, root: '/project', outDir: '/project' })).toBe(false);
      const result = pruneCopiedAuthoringLeftovers({
        projectRoot: f.root, publicDir: f.source, directory: f.output, emptiesOutput: false,
      });
      expect(result).toEqual({ files: [], bytes: 0 });
      for (const relative of Object.keys(f.leftovers)) expect(existsSync(join(f.output, relative))).toBe(true);
    } finally {
      f.cleanup();
    }
  });

  it('preserves mismatched, non-file and symlinked targets', () => {
    const f = pruneFixture();
    const other = mkdtempSync(join(tmpdir(), 'uplandin-prune-other-'));
    try {
      writeFileSync(join(f.output, 'prototypes/blender-chukar/slice.blend'), 'user replaced this');
      rmSync(join(f.output, 'prototypes/blender-chukar/slice.blend1'));
      mkdirSync(join(f.output, 'prototypes/blender-chukar/slice.blend1'));
      const result = pruneCopiedAuthoringLeftovers({
        projectRoot: f.root, publicDir: f.source, directory: f.output, emptiesOutput: true,
      });
      expect(result.files).toEqual(['nested/.DS_Store']);
      expect(readFileSync(join(f.output, 'prototypes/blender-chukar/slice.blend'), 'utf8')).toBe('user replaced this');
      expect(existsSync(join(f.output, 'prototypes/blender-chukar/slice.blend1'))).toBe(true);

      const realOut = join(other, 'real-out');
      mkdirSync(join(realOut, 'prototypes/blender-chukar'), { recursive: true });
      writeFileSync(join(realOut, 'prototypes/blender-chukar/slice.blend'), f.leftovers['prototypes/blender-chukar/slice.blend']);
      const linkOut = join(other, 'link-out');
      symlinkSync(realOut, linkOut);
      expect(pruneCopiedAuthoringLeftovers({
        projectRoot: f.root, publicDir: f.source, directory: linkOut, emptiesOutput: true,
      })).toEqual({ files: [], bytes: 0 });
      expect(existsSync(join(realOut, 'prototypes/blender-chukar/slice.blend'))).toBe(true);

      const external = join(other, 'external');
      mkdirSync(join(external, 'blender-chukar'), { recursive: true });
      writeFileSync(join(external, 'blender-chukar/slice.blend'), f.leftovers['prototypes/blender-chukar/slice.blend']);
      const linkedComponentOut = join(other, 'linked-component-out');
      mkdirSync(linkedComponentOut, { recursive: true });
      symlinkSync(external, join(linkedComponentOut, 'prototypes'));
      expect(pruneCopiedAuthoringLeftovers({
        projectRoot: f.root, publicDir: f.source, directory: linkedComponentOut, emptiesOutput: true,
      })).toEqual({ files: [], bytes: 0 });
      expect(existsSync(join(external, 'blender-chukar/slice.blend'))).toBe(true);
    } finally {
      f.cleanup(); rmSync(other, { recursive: true, force: true });
    }
  });

  it('never prunes source, project root or source-tree output folders', () => {
    const f = pruneFixture();
    try {
      for (const directory of [f.source, f.root, join(f.root, 'src')]) {
        if (directory === join(f.root, 'src')) {
          mkdirSync(join(directory, 'prototypes/blender-chukar'), { recursive: true });
          writeFileSync(join(directory, 'prototypes/blender-chukar/slice.blend'), f.leftovers['prototypes/blender-chukar/slice.blend']);
        }
        expect(pruneCopiedAuthoringLeftovers({
          projectRoot: f.root, publicDir: f.source, directory, emptiesOutput: true,
        })).toEqual({ files: [], bytes: 0 });
      }
      expect(existsSync(join(f.source, 'prototypes/blender-chukar/slice.blend'))).toBe(true);
      expect(existsSync(join(f.root, 'src/prototypes/blender-chukar/slice.blend'))).toBe(true);
    } finally {
      f.cleanup();
    }
  });
});
