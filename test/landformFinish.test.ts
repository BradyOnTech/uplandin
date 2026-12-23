import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import { chukarRimModules } from '../src/game/chukarCanyon';
import { LandscapeModel } from '../src/game/landscape';
import { buildHorizon, horizonLand } from '../src/three/horizon';
import { ChukarRimrock, chukarRimModuleGeometry } from '../src/three/subsystems/chukarRimrock';

describe('Chukar eroded rimrock finish', () => {
  it('keeps broken outcrop budgets below the palisade baseline and cants the crowns', () => {
    for (const quality of ['high', 'lite'] as const) {
      for (let variant = 0; variant < 3; variant++) {
        const a = chukarRimModuleGeometry(variant, quality), b = chukarRimModuleGeometry(variant, quality);
        a.computeBoundingBox(); const pa = a.getAttribute('position'), pb = b.getAttribute('position'), ca = a.getAttribute('color');
        expect(pa.count).toBe(pb.count);
        for (let i = 0; i < pa.count; i += 37) expect(pa.getY(i)).toBe(pb.getY(i));
        expect(pa.count / 3).toBeLessThanOrEqual(quality === 'high' ? 100 : 50);
        expect(a.boundingBox!.max.y).toBeLessThanOrEqual(1);
        expect(a.boundingBox!.max.y).toBeGreaterThan(.9);
        const crown: number[] = [];
        for (let i = 0; i < pa.count; i++) if (pa.getY(i) > .58) crown.push(pa.getY(i));
        crown.sort((x, y) => x - y);
        expect(crown.length).toBeGreaterThan(6);
        expect(crown[crown.length - 1] - crown[0]).toBeGreaterThan(.25);
        const tones = new Set<string>();
        for (let i = 0; i < ca.count; i++) tones.add(`${ca.getX(i).toFixed(3)},${ca.getY(i).toFixed(3)},${ca.getZ(i).toFixed(3)}`);
        expect(tones.size).toBeGreaterThan(12);
        a.dispose(); b.dispose();
      }
    }
    const high = [0, 1, 2].map(v => chukarRimModuleGeometry(v, 'high'));
    const lite = [0, 1, 2].map(v => chukarRimModuleGeometry(v, 'lite'));
    for (let v = 0; v < 3; v++) {
      expect(lite[v].getAttribute('position').count).toBeLessThan(high[v].getAttribute('position').count * .7);
      high[v].dispose(); lite[v].dispose();
    }
  });

  it('exposes only rendered rim meshes to shots and keeps near bounds current on refill', () => {
    const landscape = new LandscapeModel(getArea('chukar-ridge'));
    const material = new THREE.MeshBasicMaterial({ vertexColors: true });
    const rim = new ChukarRimrock(landscape, 'high', material);
    try {
      const count = chukarRimModules().length;
      expect(rim.far.count).toBe(count);
      expect((rim as unknown as { blocker?: unknown }).blocker).toBeUndefined();
      expect(rim.root.getObjectByName('Chukar rim shot blocker')).toBeUndefined();
      expect(rim.near.every(mesh => rim.root.children.includes(mesh))).toBe(true);
      const first = chukarRimModules()[0], world = landscape.propertyToWorld(first.x, first.y, { x: 0, z: 0 });
      rim.update({ x: world.x, y: 100, z: world.z });
      const active = rim.near.filter(mesh => mesh.count > 0);
      expect(active.length).toBeGreaterThan(0);
      for (const mesh of active) expect(mesh.boundingSphere?.radius).toBeGreaterThan(0);
      const stats = rim.stats();
      expect(stats.farTriangles).toBe(16 * count);
      expect(stats.nearTriangles.some(n => n > 0)).toBe(true);
      expect(stats.apronTriangles).toBeLessThan(4000);
    } finally {
      rim.dispose(); material.dispose();
    }
  });
});

describe('Sharptail quiet rolling horizon', () => {
  const landscape = new LandscapeModel(getArea('sharptail-prairie'));
  const horizon = buildHorizon('sharptail-prairie', horizonLand(landscape))!;

  it('keeps low rolling swells under the 2.5 degree ceiling and seamless all round', () => {
    expect(horizon.layers).toHaveLength(1);
    const samples = Array.from({ length: 720 }, (_, i) => horizon.sample(0, (i * .5 - 180) * Math.PI / 180));
    expect(samples.every(sample => sample.crown === 0)).toBe(true);
    expect(samples.every(sample => sample.crest > 0)).toBe(true);
    const crests = samples.map(sample => sample.crest);
    const maxAngle = Math.max(...samples.map(sample => Math.atan2(sample.crest, horizon.layers[0].radius) * 180 / Math.PI));
    expect(maxAngle).toBeLessThan(2.5);
    expect(Math.max(...crests) - Math.min(...crests)).toBeGreaterThan(24);
    expect(Math.max(...crests) - Math.min(...crests)).toBeLessThan(36);
    expect(horizon.sample(0, Math.PI).crest).toBeCloseTo(horizon.sample(0, -Math.PI).crest, 5);
  });

  it('rolls across the high-ground vista rather than sitting as a flat belt', () => {
    // The staged vista looks east from the high ground: yaw -90° puts the
    // ring's +90° azimuth at centre, and the ~96° horizontal opening spans
    // theta +42° to +138°.
    const view = Array.from({ length: 193 }, (_, i) => horizon.sample(0, (42 + i * .5) * Math.PI / 180).crest);
    const range = Math.max(...view) - Math.min(...view);
    expect(range).toBeGreaterThan(14);
    expect(range).toBeLessThan(24);
    let turns = 0;
    for (let i = 1; i < view.length - 1; i++) {
      if ((view[i] - view[i - 1]) * (view[i + 1] - view[i]) < 0) turns++;
    }
    expect(turns).toBeGreaterThanOrEqual(2);
  });
});
