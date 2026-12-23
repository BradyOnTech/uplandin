import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import { CHUKAR_RIVER_LEVEL, chukarRiverY, chukarRimModules } from '../src/game/chukarCanyon';
import { CHUKAR_PLACES } from '../src/game/chukarRidge';
import { LandscapeModel } from '../src/game/landscape';
import type { Ctx } from '../src/three/engine';
import { chukarGrassGeometry, chukarSageGeometry } from '../src/three/assets/chukarPlants';
import { CHUKAR_SAGE_TONES, ChukarEnvironmentSystem, chukarTrackDistance } from '../src/three/subsystems/chukarEnvironment';
import { chukarRimApronGeometry, chukarRimModuleGeometry, chukarRimSlabGeometry } from '../src/three/subsystems/chukarRimrock';
import { CHUKAR_GROUND_DETAIL, buildChukarFarRimGeometry, buildChukarHorizonGeometry, chukarHorizonStrips, createChukarRiver, paintChukarGround } from '../src/three/subsystems/chukarTerrain';
import { chukarGroundAt, type ChukarGround } from '../src/game/chukarHabitat';
import { groundQuailTrackGeometry, quailGroundTileAt } from '../src/three/subsystems/quailGroundGeometry';
import { buildQuailTerrainGeometry } from '../src/three/subsystems/quailTerrain';

const area = getArea('chukar-ridge'), landscape = new LandscapeModel(area);

describe('Chukar Ridge scenery', () => {
  it('builds the remembered places solid, and the rimrock stops the hunter and the shot', async () => {
    const ctx = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), quality: 'lite', time: 0, timeOfDay: 'morning', paused: true,
      events: new EventTarget(), renderer: { domElement: new EventTarget() } } as unknown as Ctx;
    const environment = new ChukarEnvironmentSystem(landscape);
    await environment.init(ctx);
    for (const name of ['Chukar sheepherder cairn', 'Chukar juniper snag', 'Chukar wildlife guzzler', 'Chukar spring seep', 'Chukar seep willows',
      'Chukar line camp corral', 'Chukar cabin chimney', 'Chukar split rock', 'Chukar contour cattle trails'])
      expect(ctx.scene.getObjectByName(name), name).toBeDefined();
    const slabs = ctx.scene.getObjectByName('Chukar rim slabs (far)') as THREE.InstancedMesh;
    expect(slabs.count).toBe(chukarRimModules().length);
    const guzzler = landscape.propertyToWorld(CHUKAR_PLACES.guzzler.x, CHUKAR_PLACES.guzzler.y, { x: 0, z: 0 });
    expect(environment.collisionCircles().filter(c => Math.hypot(c.x - guzzler.x, c.z - guzzler.z) < 8).length).toBeGreaterThan(30);
    expect(environment.collisionCircles().length).toBeGreaterThan(chukarRimModules().length);
    const cairn = landscape.propertyToWorld(CHUKAR_PLACES.cairn.x, CHUKAR_PLACES.cairn.y, { x: 0, z: 0 });
    const y = landscape.heightAtWorld(cairn.x, cairn.z) + 1.2;
    expect(environment.blocksShot({ x: cairn.x - 8, y, z: cairn.z }, { x: cairn.x + 8, y, z: cairn.z })).toBe(true);
    expect(environment.blocksShot({ x: cairn.x - 8, y: y + 5, z: cairn.z }, { x: cairn.x + 8, y: y + 5, z: cairn.z })).toBe(false);
    // A shot through an actually drawn far-slab face hits basalt.
    slabs.updateWorldMatrix(true, false);
    const slabMatrix = new THREE.Matrix4(), slabInstance = new THREE.Matrix4();
    slabs.getMatrixAt(0, slabInstance); slabMatrix.multiplyMatrices(slabs.matrixWorld, slabInstance);
    const slabPos = slabs.geometry.getAttribute('position');
    const slabTri = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(slabPos, k).applyMatrix4(slabMatrix));
    const slabNormal = slabTri[1].clone().sub(slabTri[0]).cross(slabTri[2].clone().sub(slabTri[0])).normalize();
    const slabCenter = slabTri[0].clone().add(slabTri[1]).add(slabTri[2]).multiplyScalar(1 / 3);
    expect(environment.blocksShot(
      slabCenter.clone().addScaledVector(slabNormal, .06),
      slabCenter.clone().addScaledVector(slabNormal, -.06))).toBe(true);
    // Places stay off the paths; plants stream in around the hunter.
    for (const place of [CHUKAR_PLACES.cairn, CHUKAR_PLACES.guzzler, CHUKAR_PLACES.corral, CHUKAR_PLACES.chimney]) expect(chukarTrackDistance(area, place.x, place.y)).toBeGreaterThan(6);
    expect(environment.stats().tiles).toBeGreaterThan(0);
    environment.dispose(ctx);
  }, 120_000);

  it('builds columnar basalt within its triangle budget, cheaper on Lightweight', () => {
    const counts = (['high', 'lite'] as const).map(q => [0, 1, 2].map(v => { const g = chukarRimModuleGeometry(v, q), n = g.getAttribute('position').count / 3; g.dispose(); return n; }));
    for (const n of counts[0]) expect(n).toBeLessThanOrEqual(260);
    for (const [i, n] of counts[1].entries()) expect(n).toBeLessThan(counts[0][i] * .7);
    const slab = chukarRimSlabGeometry();
    expect(slab.getAttribute('position').count / 3).toBeLessThanOrEqual(16);
    slab.computeBoundingBox();
    // The far ridge hides inside the columns: within a module and below the lip.
    expect(slab.boundingBox!.max.y).toBeLessThan(1);
    expect(slab.boundingBox!.max.x - slab.boundingBox!.min.x).toBeLessThanOrEqual(4.2 * 0.9144 + .01);
    slab.dispose();
  });

  it('breaks the rim crowns into uneven fractures instead of flat box tops, deterministically', () => {
    for (const quality of ['high', 'lite'] as const) for (let variant = 0; variant < 3; variant++) {
      const a = chukarRimModuleGeometry(variant, quality), b = chukarRimModuleGeometry(variant, quality);
      const pa = a.getAttribute('position') as THREE.BufferAttribute, pb = b.getAttribute('position') as THREE.BufferAttribute;
      // Deterministic geometry: the same variant yields identical vertices.
      expect(pa.count).toBe(pb.count);
      for (let i = 0; i < pa.count; i += 37) expect(pa.getY(i)).toBe(pb.getY(i));
      a.computeBoundingBox();
      // The crown vertices of the module are not all at one ruling height.
      const heights: number[] = [];
      for (let i = 0; i < pa.count; i++) if (pa.getY(i) > .58) heights.push(pa.getY(i));
      heights.sort((x, y) => x - y);
      expect(heights.length).toBeGreaterThan(6);
      expect(heights[heights.length - 1] - heights[0]).toBeGreaterThan(.15);
      expect(a.boundingBox!.max.y).toBeLessThanOrEqual(1);
      a.dispose(); b.dispose();
    }
    const slab = chukarRimSlabGeometry(), p = slab.getAttribute('position') as THREE.BufferAttribute, peaks: number[] = [];
    for (let i = 0; i < p.count; i++) if (p.getY(i) > .5) peaks.push(p.getY(i));
    expect(new Set(peaks.map(v => v.toFixed(2))).size).toBeGreaterThanOrEqual(4);
    slab.dispose();
  });

  it('lays slope-following talus aprons on the real ground, within the draw budget', () => {
    const apron = (quality: 'high' | 'lite') => chukarRimApronGeometry(landscape, quality);
    const high = apron('high'), lite = apron('lite'), again = apron('high');
    const hp = high.getAttribute('position') as THREE.BufferAttribute, lp = lite.getAttribute('position') as THREE.BufferAttribute;
    expect(hp.count).toBeGreaterThan(lp.count);
    expect(lp.count).toBeLessThan(hp.count * .7);
    // Every apron vertex sits just above the authoritative ground it is draped on.
    for (let i = 0; i < hp.count; i += 29) {
      const lift = hp.getY(i) - landscape.heightAtWorld(hp.getX(i), hp.getZ(i));
      expect(lift).toBeGreaterThan(-.05); expect(lift).toBeLessThan(.3);
    }
    // Deterministic and grounded: a second build produces the same mesh.
    const hp2 = again.getAttribute('position') as THREE.BufferAttribute;
    expect(hp2.count).toBe(hp.count);
    for (let i = 0; i < hp.count; i += 53) expect(hp2.getY(i)).toBe(hp.getY(i));
    high.computeBoundingBox(); lite.computeBoundingBox(); again.computeBoundingBox();
    expect(high.boundingBox!.min.y).toBeGreaterThan(-80);
    high.dispose(); lite.dispose(); again.dispose();
  });

  it('paints benches, cheat slopes, talus and rimrock as distinct values', () => {
    const ground: ChukarGround = { cover: 'cheat', sage: 0, cheat: 0, bunchgrass: 0, talus: 0, rimrock: 0, seep: 0, s: 0, band: '', draw: 0, crest: 0, southness: 0 };
    const buckets: Record<string, { lum: number; warm: number; n: number }> = {
      bench: { lum: 0, warm: 0, n: 0 }, cheat: { lum: 0, warm: 0, n: 0 }, talus: { lum: 0, warm: 0, n: 0 }, rimrock: { lum: 0, warm: 0, n: 0 },
    };
    const color = new THREE.Color(), rims = chukarRimModules();
    const add = (bucket: string, x: number, y: number) => {
      if (buckets[bucket].n >= 120) return;
      paintChukarGround(landscape, x, y, color);
      buckets[bucket].lum += color.r * .2126 + color.g * .7152 + color.b * .0722;
      buckets[bucket].warm += color.r - color.b; buckets[bucket].n++;
    };
    // Walk across the wall from a sample of intact rims: rimrock at the face,
    // talus just downhill, then benches and cheat slopes further out.
    for (let i = 0; i < rims.length; i += 23) {
      const m = rims[i];
      chukarGroundAt(m.x, m.y, ground);
      if (ground.rimrock > .8) add('rimrock', m.x, m.y);
      for (const dir of [1, -1]) for (let d = 2; d <= 220; d += 2) {
        const x = m.x + m.nx * d * dir, y = m.y + m.ny * d * dir;
        if (x < area.world.x + 10 || y < area.world.y + 10 || x > area.world.x + area.world.w - 10 || y > area.world.y + area.world.h - 10) break;
        chukarGroundAt(x, y, ground);
        if (ground.rimrock > .8) add('rimrock', x, y);
        else if (ground.talus > .7 && ground.seep === 0) add('talus', x, y);
        else if ((ground.band.endsWith('-bench') || ground.band === 'rim-flat') && ground.cheat < .5 && ground.sage < .4) add('bench', x, y);
        else if (ground.band.endsWith('-cheat') && ground.cheat > .72 && ground.talus < .2) add('cheat', x, y);
      }
    }
    for (const b of Object.values(buckets)) { expect(b.n).toBeGreaterThan(8); b.lum /= b.n; b.warm /= b.n; }
    // Cheat is the warm gold slope; the bench is cooler and dustier; talus is
    // darker still, and the basalt rim is the darkest and least warm.
    expect(buckets.cheat.warm).toBeGreaterThan(buckets.bench.warm + .02);
    expect(buckets.bench.lum).toBeGreaterThan(buckets.talus.lum + .025);
    expect(buckets.talus.lum).toBeGreaterThan(buckets.rimrock.lum + .015);
  });

  it('greys the sage: silver, not saturated green', () => {
    const hsl = { h: 0, s: 0, l: 0 };
    for (const tone of CHUKAR_SAGE_TONES) {
      new THREE.Color(tone).getHSL(hsl, THREE.SRGBColorSpace);
      expect(hsl.s).toBeLessThan(.12);
      expect(hsl.l).toBeGreaterThan(.38); expect(hsl.l).toBeLessThan(.6);
    }
  });

  it.each([chukarGrassGeometry, chukarSageGeometry])('reduces distant plant geometry while retaining height and spread', make => {
    const close = make(false), distant = make(true); close.computeBoundingBox(); distant.computeBoundingBox();
    const a = close.boundingBox!.getSize(new THREE.Vector3()), b = distant.boundingBox!.getSize(new THREE.Vector3());
    expect(distant.getAttribute('position').count).toBeLessThan(close.getAttribute('position').count * .6);
    expect(close.getAttribute('position').count / 3).toBeLessThan(500);
    expect(Math.abs(a.y - b.y)).toBeLessThan(.2); expect(Math.abs(a.x - b.x)).toBeLessThan(.35); expect(Math.abs(a.z - b.z)).toBeLessThan(.35);
    close.dispose(); distant.dispose();
  });

  it.each(['high', 'lite'] as const)('keeps the paths on actual %s terrain triangles at both distances', quality => {
    const source = new THREE.BufferGeometry(), positions: number[] = [];
    const trail = area.trails.find(t => t.id === 'river-road-climb')!;
    for (const p of [trail.points[3], trail.points[20], trail.points[60]]) for (const [dx, dy] of [[0, 0], [.65, 0], [0, .7]]) {
      const w = landscape.propertyToWorld(p.x + dx, p.y + dy, { x: 0, z: 0 }); positions.push(w.x, 0, w.z);
    }
    source.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    source.setAttribute('color', new THREE.Float32BufferAttribute(Array(positions.length / 3 * 4).fill(1), 4));
    source.setIndex(Array.from({ length: positions.length / 3 }, (_, i) => i));
    const detail = CHUKAR_GROUND_DETAIL[quality], road = groundQuailTrackGeometry(landscape, source, detail);
    const p = road.getAttribute('position'), far = road.getAttribute('quailFarGround');
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), ray = new THREE.Raycaster();
    for (const level of ['near', 'far'] as const) for (let i = 0; i < p.count; i++) {
      const property = landscape.worldToProperty(p.getX(i), p.getZ(i), { x: 0, y: 0 });
      const tile = quailGroundTileAt(landscape, property.x, property.y);
      const geometry = buildQuailTerrainGeometry(landscape, tile.x, tile.y, tile.width, tile.depth, detail[level]);
      const mesh = new THREE.Mesh(geometry, material); mesh.updateMatrixWorld(true);
      ray.set(new THREE.Vector3(p.getX(i), 1000, p.getZ(i)), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObject(mesh)[0]; expect(hit).toBeDefined();
      expect((level === 'near' ? p.getY(i) : far.getX(i)) - hit.point.y).toBeCloseTo(.032, 4); geometry.dispose();
    }
    source.dispose(); road.dispose(); material.dispose();
  });
});

describe('Chukar Ridge beyond the fence', () => {
  it('samples the authoritative surface in both tiers within a bounded horizon budget', () => {
    const totals: number[] = [];
    for (const quality of ['high', 'lite'] as const) {
      let triangles = 0;
      for (const [x, y, w, h] of chukarHorizonStrips(area.world)) {
        const geometry = buildChukarHorizonGeometry(landscape, x, y, w, h, CHUKAR_GROUND_DETAIL[quality].horizonSpacing);
        const vertices = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
        for (let i = 0; i < vertices.count; i += 41) {
          expect(Number.isFinite(vertices.getY(i))).toBe(true);
          expect(Math.hypot(normals.getX(i), normals.getY(i), normals.getZ(i))).toBeCloseTo(1, 4);
          const property = landscape.worldToProperty(vertices.getX(i), vertices.getZ(i), { x: 0, y: 0 });
          const offset = landscape.heightAtProperty(property.x, property.y) - vertices.getY(i);
          expect(Math.min(Math.abs(offset), Math.abs(offset - 3))).toBeLessThan(.002);
        }
        triangles += vertices.count / 3; geometry.dispose();
      }
      totals.push(triangles);
    }
    expect(totals[0]).toBeLessThan(110_000); expect(totals[1]).toBeLessThan(totals[0] * .5);
  });

  it('breaks the far canyon rim with a deterministic, bounded rimrock crest', () => {
    const a = buildChukarFarRimGeometry(landscape), b = buildChukarFarRimGeometry(landscape);
    const pa = a.getAttribute('position') as THREE.BufferAttribute, pb = b.getAttribute('position') as THREE.BufferAttribute;
    expect(pa.count).toBe(pb.count);
    expect(pa.count / 3).toBeLessThanOrEqual(1500);
    expect(pa.count / 3).toBeGreaterThan(400);
    for (let i = 0; i < pa.count; i += 31) {
      expect(pa.getY(i)).toBe(pb.getY(i));
      expect(Number.isFinite(pa.getX(i))).toBe(true);
      // Every vertex lies well beyond the property's south fence, across the river.
      const p = landscape.worldToProperty(pa.getX(i), pa.getZ(i), { x: 0, y: 0 });
      expect(p.y).toBeGreaterThan(area.world.y + area.world.h);
    }
    a.computeBoundingBox(); expect(a.boundingBox!.max.x - a.boundingBox!.min.x).toBeGreaterThan(3500);
    a.dispose(); b.dispose();
  });

  it('lays the river in the canyon floor below the property, where the land meets it', () => {
    const river = createChukarRiver(landscape), p = river.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i += 9) {
      expect(p.getY(i)).toBeCloseTo(CHUKAR_RIVER_LEVEL, 4);
      const property = landscape.worldToProperty(p.getX(i), p.getZ(i), { x: 0, y: 0 });
      expect(property.y).toBeGreaterThan(area.world.y + area.world.h);
      expect(Math.abs(property.y - chukarRiverY(property.x))).toBeLessThan(40);
      // The canyon floor at the river's edge sits just under the water.
      expect(landscape.heightAtProperty(property.x, chukarRiverY(property.x))).toBeLessThan(CHUKAR_RIVER_LEVEL + .5);
    }
    river.geometry.dispose(); (river.material as THREE.Material).dispose();
  });
});
