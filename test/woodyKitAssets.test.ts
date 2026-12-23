import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/** Bounds of each named mesh in a GLB the woody kit exported (y up). */
function glbMeshBounds(path: string): Record<string, { min: number[]; max: number[] }> {
  const file = readFileSync(path), length = file.readUInt32LE(12);
  const gltf = JSON.parse(file.subarray(20, 20 + length).toString('utf8'));
  const out: Record<string, { min: number[]; max: number[] }> = {};
  for (const mesh of gltf.meshes) for (const primitive of mesh.primitives) {
    const accessor = gltf.accessors[primitive.attributes.POSITION];
    out[mesh.name] = { min: accessor.min, max: accessor.max };
  }
  return out;
}

/** Bounds over every mesh whose name has `part` in it (leaf sprays or wood). */
function partBounds(meshes: Record<string, { min: number[]; max: number[] }>, part: string): { min: number[]; max: number[] } {
  const parts = Object.entries(meshes).filter(([name]) => name.includes(part)).map(([, bounds]) => bounds);
  return { min: [0, 1, 2].map(k => Math.min(...parts.map(b => b.min[k]))), max: [0, 1, 2].map(k => Math.max(...parts.map(b => b.max[k]))) };
}

describe('the Red Plains woody kit', () => {
  const kit = (name: string) => glbMeshBounds(`public/models/woody-kit/${name}.glb`);
  const triangles = (name: string): Record<string, number> => {
    const file = readFileSync(`public/models/woody-kit/${name}.glb`), length = file.readUInt32LE(12);
    const gltf = JSON.parse(file.subarray(20, 20 + length).toString('utf8'));
    return Object.fromEntries(gltf.meshes.map((mesh: { name: string; primitives: { attributes: { POSITION: number } }[] }) =>
      [mesh.name.split(' / ')[1], gltf.accessors[mesh.primitives[0].attributes.POSITION].count / 3]));
  };
  it('grows sand plum open at ground level, closed above', () => {
    for (const detail of ['high', 'lite']) {
      const meshes = kit(`sand-plum-${detail}`);
      const foliage = partBounds(meshes, 'foliage');
      // Leaves start a fifth of the way up or more: the covey's shade beneath.
      expect(foliage.min[1] / foliage.max[1]).toBeGreaterThan(.18);
      // Rounded and spreading: wider than tall.
      expect(Math.max(foliage.max[0] - foliage.min[0], foliage.max[2] - foliage.min[2])).toBeGreaterThan(foliage.max[1] * 1.2);
    }
  });

  it('spreads mesquite wider than it is tall, on trunks leaning out from the ground', () => {
    for (const detail of ['high', 'lite', 'far']) {
      const meshes = kit(`mesquite-${detail}`);
      const foliage = partBounds(meshes, 'foliage');
      const wood = partBounds(meshes, 'wood');
      const spread = Math.max(foliage.max[0] - foliage.min[0], foliage.max[2] - foliage.min[2]);
      expect(spread).toBeGreaterThan(foliage.max[1] * 1.1);
      // The crown droops low at its edges instead of sitting on a pole.
      expect(foliage.min[1]).toBeLessThan(foliage.max[1] * .45);
      expect(wood.min[1]).toBeLessThan(.05);
    }
  });

  it('keeps every far thicket on the ground', () => {
    for (const name of ['sand-plum-far', 'shinnery-far', 'sand-sage-far']) {
      const lowest = Math.min(...Object.values(kit(name)).map(bounds => bounds.min[1]));
      expect(lowest).toBeLessThan(.08);
    }
  });

  it('grows shinnery as a low leafy mound down to the sand', () => {
    for (const detail of ['high', 'lite']) {
      const foliage = partBounds(kit(`shinnery-${detail}`), 'foliage');
      const width = Math.max(foliage.max[0] - foliage.min[0], foliage.max[2] - foliage.min[2]);
      expect(width).toBeGreaterThan(foliage.max[1] * 1.2);
      expect(foliage.min[1]).toBeLessThan(.08);
    }
  });

  it('builds sand plum and shinnery High/Lite as rooted leaf tufts with inner bunches in the foliage mesh only, within caps', () => {
    for (const [species, high, lite, highLeaves, liteLeaves] of [
      ['sand-plum', 594, 358, 468, 274], ['shinnery', 358, 153, 302, 125],
    ] as const) {
      const h = triangles(`${species}-high`), l = triangles(`${species}-lite`), f = triangles(`${species}-far`);
      // The old faceted lobe cores are gone; wood + single-triangle leaf
      // sprays now carry the full tier budget with no foliage-core mesh.
      expect(h['foliage-core']).toBeUndefined();
      expect(l['foliage-core']).toBeUndefined();
      expect(h.wood + h.foliage).toBeLessThanOrEqual(high);
      expect(l.wood + l.foliage).toBeLessThanOrEqual(lite);
      expect(h.foliage).toBeGreaterThanOrEqual(highLeaves);
      expect(l.foliage).toBeGreaterThanOrEqual(liteLeaves);
      expect(h.wood).toBeGreaterThan(0);
      expect(l.wood).toBeGreaterThan(0);
      // Far keeps the original <=40-triangle ceiling and >20 foliage tris,
      // now as two unequal stemmed closed foliage-lobe meshes plus wood.
      expect(f.foliage).toBeUndefined();
      expect(f['foliage-core']).toBeUndefined();
      const farFoliage = Object.entries(f).filter(([part]) => part.startsWith('foliage'))
        .reduce((sum, [, count]) => sum + count, 0);
      expect(farFoliage).toBeGreaterThan(20);
      expect((f.wood ?? 0) + farFoliage).toBeLessThanOrEqual(40);
    }
  });

  it('keeps thicket crowns full above open lower stems for dog-level sightlines', () => {
    for (const detail of ['high', 'lite']) {
      const plum = partBounds(kit(`sand-plum-${detail}`), 'foliage');
      const plumHeight = plum.max[1] - plum.min[1];
      // The sand-plum crown lifts clear of the stem zone and spreads wide.
      expect(plum.min[1], `sand-plum-${detail} open base`).toBeGreaterThan(plum.max[1] * .24);
      expect(Math.max(plum.max[0] - plum.min[0], plum.max[2] - plum.min[2])).toBeGreaterThan(plumHeight * 1.35);
      // Shinnery stays a low broad motte down at the sand.
      const shinnery = partBounds(kit(`shinnery-${detail}`), 'foliage');
      const shinneryHeight = shinnery.max[1] - shinnery.min[1];
      expect(shinnery.min[1], `shinnery-${detail} ground cover`).toBeLessThan(.08);
      expect(Math.max(shinnery.max[0] - shinnery.min[0], shinnery.max[2] - shinnery.min[2])).toBeGreaterThan(shinneryHeight * 1.8);
      // Mesquite's crown stays above the trunks' open lower limbs.
      const mesquite = partBounds(kit(`mesquite-${detail}`), 'foliage');
      expect(mesquite.min[1], `mesquite-${detail} open limbs`).toBeGreaterThan(mesquite.max[1] * .28);
    }
  });

  it('builds mesquite as a multi-trunk leaf-spray dome within its High/Lite caps', () => {
    const h = triangles('mesquite-high'), l = triangles('mesquite-lite'), f = triangles('mesquite-far');
    expect(h['foliage-core']).toBeUndefined();
    expect(l['foliage-core']).toBeUndefined();
    expect(h.wood + h.foliage).toBeLessThanOrEqual(843);
    expect(l.wood + l.foliage).toBeLessThanOrEqual(336);
    expect(h.foliage).toBeGreaterThanOrEqual(648);
    expect(l.foliage).toBeGreaterThanOrEqual(256);
    expect((f.wood ?? 0) + (f.foliage ?? 0) + (f['foliage-core'] ?? 0)).toBeLessThanOrEqual(90);
    // High keeps the full limb structure and denser sprays; Lite prunes some
    // stems but keeps its own complete leaf canopy.
    expect(h.wood).toBeGreaterThan(l.wood);
    expect(h.foliage).toBeGreaterThan(l.foliage);
    expect(l.foliage).toBeGreaterThan(l.wood);
  });

  it('keeps the rebuilt GLBs and the manifest records in sync', () => {
    const manifest = JSON.parse(readFileSync('public/models/woody-kit/manifest.json', 'utf8')) as {
      assets: { id: string; triangles: number; bytes: number }[];
    };
    for (const id of ['sand-plum-high', 'sand-plum-lite', 'sand-plum-far', 'shinnery-high', 'shinnery-lite', 'shinnery-far', 'mesquite-high', 'mesquite-lite', 'mesquite-far']) {
      const record = manifest.assets.find(asset => asset.id === id);
      const parts = triangles(id), total = Object.values(parts).reduce((sum, count) => sum + count, 0);
      expect(record, id).toBeDefined();
      expect(record!.triangles, id).toBe(total);
      expect(record!.bytes, id).toBe(readFileSync(`public/models/woody-kit/${id}.glb`).length);
    }
  });
});

describe('woody-kit authoring pipeline', () => {
  it('regenerates the Red Plains trio GLBs and manifest deterministically from the shared source', () => {
    const out = execFileSync('python3', ['tools3d/assets/woody-kit/direct.py', '--check'], { encoding: 'utf8' });
    expect(JSON.parse(out.trim().split('\n').at(-1)!)).toMatchObject({ result: 'passed', assets: 9 });
  });

  it('keeps all authoring geometry in the shared module rather than either exporter', () => {
    const dir = 'tools3d/assets/woody-kit/';
    const build = readFileSync(`${dir}build.py`, 'utf8');
    const direct = readFileSync(`${dir}direct.py`, 'utf8');
    const geometry = readFileSync(`${dir}woody_geometry.py`, 'utf8');
    expect(build).toMatch(/from woody_geometry import/);
    expect(direct).toMatch(/from woody_geometry import/);
    for (const source of [build, direct]) {
      expect(source).not.toMatch(/^def (blob|lobe|crown|sand_plum|shinnery|mesquite)\(/m);
    }
    for (const name of ['blob', 'lobe', 'crown', 'sand_plum', 'shinnery', 'mesquite']) {
      expect(geometry).toMatch(new RegExp(`^def ${name}\\(`, 'm'));
    }
    // The offline emitter imports only the standard library and shared module.
    expect(direct).not.toMatch(/^(?:import|from) (?!argparse|json|struct|sys|pathlib|woody_geometry)/m);
  });
});
