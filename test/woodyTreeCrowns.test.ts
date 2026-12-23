import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Authoring checks for the broadleaf tree cards and the distance thicket
 * clusters. The Python probe imports the shared generator (the canonical
 * source for build.py and direct.py) and emits measured placement, topology,
 * rooting and determinism facts; the assertions pin the budgets and intent.
 */
const PROBE = String.raw`
import json, math, sys
from pathlib import Path
sys.path.insert(0, str(Path('tools3d/assets/woody-kit').resolve()))
import woody_geometry as g

def triangle_count(part):
    return sum(len(face) - 2 for face in part.f)

def surface_hit(verts, faces, center, d):
    cx, cy, cz = center
    dx, dy, dz = d
    best = None
    for face in faces:
        for k in range(1, len(face) - 1):
            a, b, c = (verts[i] for i in (face[0], face[k], face[k + 1]))
            e1 = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
            e2 = (c[0] - a[0], c[1] - a[1], c[2] - a[2])
            pv = (dy * e2[2] - dz * e2[1], dz * e2[0] - dx * e2[2], dx * e2[1] - dy * e2[0])
            det = e1[0] * pv[0] + e1[1] * pv[1] + e1[2] * pv[2]
            if abs(det) < 1e-9:
                continue
            tv = (cx - a[0], cy - a[1], cz - a[2])
            u = (tv[0] * pv[0] + tv[1] * pv[1] + tv[2] * pv[2]) / det
            if u < -1e-6 or u > 1 + 1e-6:
                continue
            q = (tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0])
            v = (dx * q[0] + dy * q[1] + dz * q[2]) / det
            if v < -1e-6 or u + v > 1 + 1e-6:
                continue
            t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det
            if t > 1e-6 and (best is None or t < best):
                best = t
    return best

def signature(parts):
    return [(kind, tuple(tuple(round(x, 9) for x in v) for v in part.v),
             tuple(tuple(face) for face in part.f),
             tuple(tuple(round(x, 9) for x in color) for color in part.c))
            for part, kind in parts if part.f]

def point_inside(pt, part):
    # Odd crossing count along one non-axis ray; closed lobe solids only.
    dx, dy, dz = 0.577350269, 0.487, 0.654
    hits = 0
    for face in part.f:
        for k in range(1, len(face) - 1):
            a, b, c = (part.v[i] for i in (face[0], face[k], face[k + 1]))
            e1 = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
            e2 = (c[0] - a[0], c[1] - a[1], c[2] - a[2])
            pv = (dy * e2[2] - dz * e2[1], dz * e2[0] - dx * e2[2], dx * e2[1] - dy * e2[0])
            det = e1[0] * pv[0] + e1[1] * pv[1] + e1[2] * pv[2]
            if abs(det) < 1e-9:
                continue
            tv = (pt[0] - a[0], pt[1] - a[1], pt[2] - a[2])
            u = (tv[0] * pv[0] + tv[1] * pv[1] + tv[2] * pv[2]) / det
            if u < -1e-6 or u > 1 + 1e-6:
                continue
            q = (tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0])
            v = (dx * q[0] + dy * q[1] + dz * q[2]) / det
            if v < -1e-6 or u + v > 1 + 1e-6:
                continue
            t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det
            if t > 1e-6:
                hits += 1
    return hits % 2 == 1

out = {'trees': {}, 'far': {}, 'farTrees': {}}

for species in ('hackberry', 'elm', 'cottonwood'):
    for detail in ('high', 'lite'):
        key = species + '-' + detail
        parts = g.species_parts(species, detail)
        again = g.species_parts(species, detail)
        by_kind = {kind: part for part, kind in parts if part.f}
        hi = detail == 'high'
        sides = 6 if hi else 5
        cards_per_lobe = 22 if hi else 13
        leaf, core = by_kind['foliage'], by_kind['foliage-core']
        core_verts_per_lobe = 2 + 2 * sides
        core_faces_per_lobe = 3 * sides
        rooted = 0
        total = 0
        max_exposure = 0.0
        for li, (center, radii, _color) in enumerate(leaf.lobes):
            cv = core.v[li * core_verts_per_lobe:(li + 1) * core_verts_per_lobe]
            cf = [[idx - li * core_verts_per_lobe for idx in face]
                  for face in core.f[li * core_faces_per_lobe:(li + 1) * core_faces_per_lobe]]
            scale = min(radii[0], radii[1], radii[2] * 1.4)
            for ci in range(cards_per_lobe):
                vi = (li * cards_per_lobe + ci) * (4 if hi else 3)
                if hi:
                    v0, _v1, v2, _v3 = leaf.v[vi:vi + 4]
                    p = tuple((v0[k] + .35 * v2[k]) / 1.35 for k in range(3))
                    tip = v2
                else:
                    v0, v1, v2 = leaf.v[vi:vi + 3]
                    mid = tuple((v0[k] + v1[k]) / 2 for k in range(3))
                    p = tuple((10 * mid[k] + 3 * v2[k]) / 13 for k in range(3))
                    tip = v2
                total += 1
                dp = tuple(p[k] - center[k] for k in range(3))
                lp = math.sqrt(sum(x * x for x in dp))
                hit = surface_hit(cv, cf, center, tuple(x / lp for x in dp))
                if hit is not None and lp < hit:
                    rooted += 1
                dt = tuple(tip[k] - center[k] for k in range(3))
                lt = math.sqrt(sum(x * x for x in dt))
                hit_tip = surface_hit(cv, cf, center, tuple(x / lt for x in dt))
                exposure = max(0.0, lt - hit_tip) / scale if hit_tip is not None else 99.0
                max_exposure = max(max_exposure, exposure)
        out['trees'][key] = {
            'triangles': {kind: triangle_count(part) for kind, part in sorted(by_kind.items())},
            'cards': total,
            'rooted': rooted,
            'maxExposureRatio': round(max_exposure, 5),
            'deterministic': signature(parts) == signature(again),
        }
    parts = g.species_parts(species, 'far')
    again = g.species_parts(species, 'far')
    out['farTrees'][species] = {
        'triangles': sum(triangle_count(part) for part, _kind in parts),
        'deterministic': signature(parts) == signature(again),
    }

for species in ('sand-plum', 'shinnery'):
    parts = g.species_parts(species, 'far')
    again = g.species_parts(species, 'far')
    wood = next(part for part, kind in parts if kind == 'wood')
    lobes = [(kind, part) for part, kind in parts if kind.startswith('foliage-lobe-')]
    allv = [v for part, _kind in parts for v in part.v]
    lo = [min(v[k] for v in allv) for k in range(3)]
    hi = [max(v[k] for v in allv) for k in range(3)]
    w, d, h = hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]
    lobe_stats = []
    for kind, part in lobes:
        edges = {}
        for face in part.f:
            for i in range(len(face)):
                a, b = face[i], face[(i + 1) % len(face)]
                edges[(min(a, b), max(a, b))] = edges.get((min(a, b), max(a, b)), 0) + 1
        parent = list(range(len(part.v)))
        def find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x
        for face in part.f:
            for i in range(len(face)):
                a, b = find(face[i]), find(face[(i + 1) % len(face)])
                if a != b:
                    parent[a] = b
        volume = 0.0
        for face in part.f:
            for k in range(1, len(face) - 1):
                a, b, c = part.v[face[0]], part.v[face[k]], part.v[face[k + 1]]
                volume += (a[0] * (b[1] * c[2] - b[2] * c[1])
                           - a[1] * (b[0] * c[2] - b[2] * c[0])
                           + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6.0
        lobe_stats.append({
            'kind': kind,
            'triangles': triangle_count(part),
            'closed': all(count == 2 for count in edges.values()),
            'components': len({find(i) for i in range(len(part.v))}),
            'volume': round(volume, 5),
            'colors': len(set(part.c)),
            'stemVerticesInside': sum(1 for wv in wood.v if point_inside(wv, part)),
        })
    colors = [color for _kind, part in lobes for color in part.c]
    hues = len({round(math.sqrt(max(c[0], 0.0)) / max(math.sqrt(max(c[1], 0.0)), 1e-9), 2) for c in colors})
    lum = [.2126 * c[0] + .7152 * c[1] + .0722 * c[2] for c in colors]
    mean_lum = sum(lum) / len(lum)
    lum_cv = (sum((x - mean_lum) ** 2 for x in lum) / len(lum)) ** .5 / max(1e-9, mean_lum)
    out['far'][species] = {
        'triangles': triangle_count(wood) + sum(triangle_count(part) for _kind, part in lobes),
        'woodTriangles': triangle_count(wood),
        'lobes': lobe_stats,
        'bounds': [round(x, 4) for x in lo + hi],
        'woodContactMinZ': round(min(v[2] for v in wood.v), 4),
        'canopyGap': round(min(v[2] for _kind, part in lobes for v in part.v) - lo[2], 4),
        'height': round(h, 4),
        'hueCount': hues,
        'luminanceCv': round(lum_cv, 4),
        'deterministic': signature(parts) == signature(again),
    }

# Sand-sage keeps its old single closed low mound.
parts = g.species_parts('sand-sage', 'far')
again = g.species_parts('sand-sage', 'far')
sage = next(part for part, kind in parts if kind == 'foliage-core')
xs = [v[0] for v in sage.v]; ys = [v[1] for v in sage.v]; zs = [v[2] for v in sage.v]
hues = len({round(math.sqrt(max(c[0], 0.0)) / max(math.sqrt(max(c[1], 0.0)), 1e-9), 2) for c in sage.c})
out['far']['sand-sage'] = {
    'triangles': triangle_count(sage),
    'bounds': [round(x, 4) for x in [min(xs), min(ys), min(zs), max(xs), max(ys), max(zs)]],
    'hueCount': hues,
    'deterministic': signature(parts) == signature(again),
}

print(json.dumps(out))
`;

interface ProbeResult {
  trees: Record<string, {
    triangles: Record<string, number>;
    cards: number;
    rooted: number;
    maxExposureRatio: number;
    deterministic: boolean;
  }>;
  far: Record<string, {
    triangles: number;
    woodTriangles?: number;
    lobes?: { kind: string; triangles: number; closed: boolean; components: number; volume: number; colors: number; stemVerticesInside: number }[];
    bounds: number[];
    woodContactMinZ?: number;
    canopyGap?: number;
    height?: number;
    hueCount: number;
    luminanceCv?: number;
    deterministic: boolean;
  }>;
  farTrees: Record<string, { triangles: number; deterministic: boolean }>;
}

function probe(): ProbeResult {
  return JSON.parse(execFileSync('python3', ['-c', PROBE], {
    encoding: 'utf8',
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  })) as ProbeResult;
}

/** Mesh triangle counts in a GLB by part name (the suffix after ' / '). */
function glbTriangles(path: string): Record<string, number> {
  const file = readFileSync(path), length = file.readUInt32LE(12);
  const gltf = JSON.parse(file.subarray(20, 20 + length).toString('utf8'));
  return Object.fromEntries(gltf.meshes.map((mesh: { name: string; primitives: { attributes: { POSITION: number }; indices?: number }[] }) => {
    const primitive = mesh.primitives[0];
    const count = primitive.indices !== undefined
      ? gltf.accessors[primitive.indices].count
      : gltf.accessors[primitive.attributes.POSITION].count;
    return [mesh.name.split(' / ').at(-1) ?? mesh.name, count / 3];
  }));
}

/** Aggregate bounds over every multi-part mesh in a GLB (Blender y-up). */
function glbBounds(path: string): { min: number[]; max: number[] } {
  const file = readFileSync(path), length = file.readUInt32LE(12);
  const gltf = JSON.parse(file.subarray(20, 20 + length).toString('utf8'));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of gltf.meshes) for (const primitive of mesh.primitives) {
    const accessor = gltf.accessors[primitive.attributes.POSITION];
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], accessor.min[k]);
      max[k] = Math.max(max[k], accessor.max[k]);
    }
  }
  return { min, max };
}

describe('woody broadleaf tree cards and multi-lobe far thicket clusters', () => {
  const data = probe();

  it('roots every broadleaf tree card in its actual lobe core and keeps tips bounded', () => {
    for (const species of ['hackberry', 'elm', 'cottonwood']) {
      for (const detail of ['high', 'lite']) {
        const key = `${species}-${detail}`;
        const tree = data.trees[key];
        expect(tree, key).toBeDefined();
        expect(tree.rooted, `${key} rooted cards`).toBe(tree.cards);
        expect(tree.maxExposureRatio, `${key} tip exposure`).toBeLessThanOrEqual(.5);
        expect(tree.deterministic, `${key} deterministic`).toBe(true);
      }
    }
  });

  it('keeps the exact tree triangle and part budgets after seating the cards', () => {
    for (const species of ['hackberry', 'elm', 'cottonwood']) {
      expect(data.trees[`${species}-high`].triangles).toEqual({ wood: 65, foliage: 264, 'foliage-core': 144 });
      expect(data.trees[`${species}-lite`].triangles).toEqual({ wood: 50, foliage: 52, 'foliage-core': 80 });
      expect(data.farTrees[species]).toEqual({ triangles: 74, deterministic: true });
    }
  });

  it('builds sand-plum-far and shinnery-far as two unequal rooted closed crowns with stems, separated tones and open understory within 40 triangles', () => {
    const expectedBounds: Record<string, number[]> = {
      'sand-plum': [-1.3909, -1.2171, -.03, 1.1413, 1.1506, 1.836],
      shinnery: [-.7612, -.959, -.03, .9027, 1.1265, 1.0098],
    };
    for (const species of ['sand-plum', 'shinnery']) {
      const far = data.far[species];
      expect(far.triangles, `${species}-far triangles`).toBe(40);
      expect(far.woodTriangles, `${species}-far stem triangles`).toBe(12);
      expect(far.lobes, `${species}-far lobes`).toHaveLength(2);
      expect(far.lobes!.map(lobe => lobe.triangles).sort((a, b) => a - b), `${species}-far uneven lobes`).toEqual([12, 16]);
      for (const lobe of far.lobes!) {
        // Every lobe is a closed outward solid: stable from every rotation,
        // never an edge-on card and never detached foliage.
        expect(lobe.closed, `${species} ${lobe.kind} closed`).toBe(true);
        expect(lobe.components, `${species} ${lobe.kind} one component`).toBe(1);
        expect(lobe.volume, `${species} ${lobe.kind} outward volume`).toBeGreaterThan(.01);
        expect(lobe.colors, `${species} ${lobe.kind} face tones`).toBeGreaterThanOrEqual(5);
        expect(lobe.stemVerticesInside, `${species} ${lobe.kind} rooted stem`).toBeGreaterThan(0);
      }
      expect(far.bounds, `${species}-far reference bounds/contact`).toEqual(expectedBounds[species]);
      expect(far.woodContactMinZ, `${species}-far rooted contact`).toBeCloseTo(-.03, 4);
      // The canopy starts well above the contact plane, leaving a visible
      // stem/negative-space zone instead of a ground-hugging low bulge.
      expect(far.canopyGap! / far.height!, `${species}-far canopy gap`).toBeGreaterThanOrEqual(.15);
      expect(far.hueCount, `${species}-far autumn tone families`).toBeGreaterThanOrEqual(4);
      expect(far.luminanceCv!, `${species}-far dark-to-sunlit spread`).toBeGreaterThanOrEqual(.4);
      expect(far.deterministic, `${species}-far deterministic`).toBe(true);
    }
  });

  it('preserves sand-sage-far and its old single closed mound', () => {
    const sage = data.far['sand-sage'];
    expect(sage.triangles).toBe(28);
    expect(sage.bounds).toEqual([-.4276, -.3942, -.03, .3565, .3782, .8976]);
    expect(sage.hueCount).toBe(1);
    expect(sage.deterministic).toBe(true);
  });

  it('keeps regenerated target GLBs and manifest records in sync with their budgets', () => {
    const manifest = JSON.parse(readFileSync('public/models/woody-kit/manifest.json', 'utf8')) as {
      assets: { id: string; triangles: number; bytes: number }[];
    };
    const targets = [
      'hackberry-high', 'hackberry-lite', 'hackberry-far',
      'elm-high', 'elm-lite', 'elm-far',
      'cottonwood-high', 'cottonwood-lite', 'cottonwood-far',
      'sand-plum-high', 'sand-plum-lite', 'sand-plum-far',
      'shinnery-high', 'shinnery-lite', 'shinnery-far',
    ];
    for (const id of targets) {
      const record = manifest.assets.find(asset => asset.id === id);
      const path = `public/models/woody-kit/${id}.glb`;
      const parts = glbTriangles(path);
      expect(record, id).toBeDefined();
      expect(record!.triangles, `${id} manifest triangles`).toBe(Object.values(parts).reduce((a, b) => a + b, 0));
      expect(record!.bytes, `${id} manifest bytes`).toBe(readFileSync(path).length);
    }
    // The far clusters keep the exact previous footprint/contact bounds in
    // their multi-part GLBs: Blender y-up maps (x, y, z) -> (x, z, -y).
    const plum = glbBounds('public/models/woody-kit/sand-plum-far.glb');
    expect(plum.min[0]).toBeCloseTo(-1.3909, 3);
    expect(plum.min[1]).toBeCloseTo(-.03, 3);
    expect(plum.min[2]).toBeCloseTo(-1.1506, 3);
    expect(plum.max[0]).toBeCloseTo(1.1413, 3);
    expect(plum.max[1]).toBeCloseTo(1.836, 3);
    expect(plum.max[2]).toBeCloseTo(1.2171, 3);
    const shinnery = glbBounds('public/models/woody-kit/shinnery-far.glb');
    expect(shinnery.min[0]).toBeCloseTo(-.7612, 3);
    expect(shinnery.min[1]).toBeCloseTo(-.03, 3);
    expect(shinnery.min[2]).toBeCloseTo(-1.1265, 3);
    expect(shinnery.max[0]).toBeCloseTo(.9027, 3);
    expect(shinnery.max[1]).toBeCloseTo(1.0098, 3);
    expect(shinnery.max[2]).toBeCloseTo(.959, 3);
  });
});
