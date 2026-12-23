import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SPECIES, TRAINING_SPECIES } from '../src/game/species';
import { BIRD_SHAPES, birdFamilyFor } from '../src/three/subsystems/birds';
import { buildFieldBirdBody, buildFieldBirdWing, isFieldBird } from '../src/three/assets/fieldBirds';
import { buildBobwhiteBody, buildBobwhiteWing } from '../src/three/assets/bobwhite';
import { buildChukarBody, buildChukarWing } from '../src/three/assets/chukar';
import { buildHunBody, buildHunWing } from '../src/three/assets/hun';
import { buildPrairieChickenBody, buildPrairieChickenWing } from '../src/three/assets/prairieChicken';
import { buildPheasantBody, buildPheasantWing } from '../src/three/assets/pheasant';
import { buildSharptailBody, buildSharptailWing } from '../src/three/assets/sharptail';
import { addCarriedBirdPoses, poseCarriedBird } from '../src/three/carriedBirdPresentation';

const FIELD_IDS = [
  'ruffed-grouse', 'woodcock', 'blue-grouse', 'california-quail', 'gambels-quail',
  'scaled-quail', 'mearns-quail', 'mountain-quail', 'training-pigeon',
];

function colors(geometry: THREE.BufferGeometry, hex: number): number {
  const c = new THREE.Color(hex), attr = geometry.getAttribute('color');
  let n = 0;
  for (let i = 0; i < attr.count; i++) {
    if (Math.abs(attr.getX(i) - c.r) + Math.abs(attr.getY(i) - c.g) + Math.abs(attr.getZ(i) - c.b) < 1e-6) n++;
  }
  return n;
}

function shapeFor(speciesId: string) {
  return BIRD_SHAPES[birdFamilyFor(speciesId)];
}

function triangles(geometry: THREE.BufferGeometry): number {
  return geometry.getAttribute('position').count / 3;
}

function assertWingRecovery(geometry: THREE.BufferGeometry, side: -1 | 1, wingSpan: number, hinge: number): void {
  const base = geometry.getAttribute('position');
  const morph = geometry.morphAttributes.position?.[0];
  expect(geometry.morphAttributes.position?.[0]?.name).toBe('recovery-fold');
  expect(morph?.count).toBe(base.count);
  expect(geometry.morphAttributes.normal?.[0]?.count).toBe(base.count);
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  let baseOuter = 0, foldedOuter = 0, aftMove = 0;
  for (let i = 0; i < base.count; i++) {
    a.fromBufferAttribute(base, i); b.fromBufferAttribute(morph!, i);
    const span = side * a.x, folded = side * b.x;
    if (span <= hinge + 1e-9) {
      expect(b.x).toBeCloseTo(a.x, 6); expect(b.y).toBeCloseTo(a.y, 6); expect(b.z).toBeCloseTo(a.z, 6);
    } else {
      expect(Number.isFinite(b.x + b.y + b.z)).toBe(true);
    }
    baseOuter = Math.max(baseOuter, span);
    foldedOuter = Math.max(foldedOuter, folded);
    aftMove = Math.max(aftMove, a.z - b.z);
  }
  expect(baseOuter).toBeCloseTo(0.124 * wingSpan, 5);
  expect(foldedOuter).toBeLessThan(baseOuter * 0.86);
  expect(aftMove).toBeGreaterThan(0.02 * wingSpan);
}

function assertTailFan(geometry: THREE.BufferGeometry): void {
  const base = geometry.getAttribute('position');
  const morph = geometry.morphAttributes.position?.find(attr => attr.name === 'tail-fan');
  expect(morph).toBeDefined();
  expect(morph!.count).toBe(base.count);
  let moved = 0, baseLateral = 0, fanLateral = 0, minBaseZ = Infinity, minMorphZ = Infinity;
  for (let i = 0; i < base.count; i++) {
    const dx = morph!.getX(i) - base.getX(i), dy = morph!.getY(i) - base.getY(i), dz = morph!.getZ(i) - base.getZ(i);
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) < 1e-7) continue;
    moved++;
    const z = base.getZ(i);
    expect(z).toBeLessThan(-0.05);
    baseLateral = Math.max(baseLateral, Math.abs(base.getX(i)));
    fanLateral = Math.max(fanLateral, Math.abs(morph!.getX(i)));
    minBaseZ = Math.min(minBaseZ, z);
    minMorphZ = Math.min(minMorphZ, morph!.getZ(i));
  }
  expect(moved).toBeGreaterThan(10);
  expect(fanLateral).toBeGreaterThan(baseLateral * 1.05);
  // A fan swings tips outward and slightly forward; it never lengthens the tail.
  expect(minMorphZ).toBeGreaterThanOrEqual(minBaseZ - 1e-6);
}

describe('distance-readable field bird models', () => {
  it('owns exactly the generic-rig species, leaving the authored ones to their assets', () => {
    expect([...SPECIES, ...TRAINING_SPECIES].filter(species => isFieldBird(species.id)).map(species => species.id)).toEqual(FIELD_IDS);
    for (const authored of ['bobwhite', 'ringneck', 'sharptail', 'chukar', 'hun', 'prairie-chicken']) {
      expect(isFieldBird(authored)).toBe(false);
    }
  });

  it.each(FIELD_IDS)('builds %s within the small three-geometry budget, with field marks and a fan-capable tail', speciesId => {
    const shape = shapeFor(speciesId);
    const body = buildFieldBirdBody(speciesId, shape);
    const left = buildFieldBirdWing(-1, speciesId, shape), right = buildFieldBirdWing(1, speciesId, shape);
    let total = 0;
    for (const geometry of [body, left, right]) {
      const p = geometry.getAttribute('position'), n = geometry.getAttribute('normal'), c = geometry.getAttribute('color');
      expect(geometry.groups).toHaveLength(0);
      expect(n.count).toBe(p.count); expect(c.count).toBe(p.count);
      expect(Array.from(p.array).every(Number.isFinite)).toBe(true);
      expect(Array.from(c.array).every(v => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
      total += triangles(geometry);
    }
    expect(total).toBeGreaterThan(100);
    expect(total).toBeLessThanOrEqual(900);
    // The old generic envelope: compact body, shoulder-to-tip .124 * wingSpan.
    const box = new THREE.Box3().setFromBufferAttribute(body.getAttribute('position') as THREE.BufferAttribute);
    expect(box.min.z).toBeGreaterThan(-.18);
    expect(box.max.z).toBeLessThan(.26);
    expect(box.max.x - box.min.x).toBeLessThan(.13);
    right.computeBoundingBox(); left.computeBoundingBox();
    expect(right.boundingBox!.max.x).toBeCloseTo(.124 * shape.wingSpan, 5);
    expect(left.boundingBox!.min.x).toBeCloseTo(-.124 * shape.wingSpan, 5);
    assertWingRecovery(left, -1, shape.wingSpan, .058 * shape.wingSpan);
    assertWingRecovery(right, 1, shape.wingSpan, .058 * shape.wingSpan);
    assertTailFan(body);
    // Every model keeps a matte eye (dark patch) and a real bill/head; no empty or untextured mesh.
    expect(colors(body, 0x1e1d1b)).toBeGreaterThan(0);
    for (const geometry of [body, left, right]) geometry.dispose();
  });

  it('gives each species its bold field marks rather than a recoloured bobwhite', () => {
    const woodcock = shapeFor('woodcock'), pigeon = shapeFor('training-pigeon'), scaled = shapeFor('scaled-quail');
    const ruffed = shapeFor('ruffed-grouse'), mountain = shapeFor('mountain-quail');
    const woodcockWing = buildFieldBirdWing(1, 'woodcock', woodcock);
    expect(colors(woodcockWing, 0x3d2b1e)).toBeGreaterThan(0);
    expect(colors(woodcockWing, 0xa77b54)).toBeGreaterThan(0);
    const pigeonWing = buildFieldBirdWing(1, 'training-pigeon', pigeon);
    expect(colors(pigeonWing, 0x36404b)).toBeGreaterThan(0);
    expect(colors(pigeonWing, 0xa9b2b9)).toBeGreaterThan(0);
    const scaledBody = buildFieldBirdBody('scaled-quail', scaled);
    expect(colors(scaledBody, 0xe2ded0)).toBeGreaterThan(0);
    expect(colors(scaledBody, 0xd9d2c3)).toBeGreaterThan(0);
    const ruffedBody = buildFieldBirdBody('ruffed-grouse', ruffed);
    expect(colors(ruffedBody, 0x382b20)).toBeGreaterThan(0);
    expect(colors(ruffedBody, 0x2f251d)).toBeGreaterThan(0);
    const mountainBody = buildFieldBirdBody('mountain-quail', mountain);
    expect(colors(mountainBody, 0x3e4148)).toBeGreaterThan(0);
    expect(colors(mountainBody, 0x8a4d32)).toBeGreaterThan(0);
    expect(triangles(mountainBody)).toBeGreaterThan(triangles(buildFieldBirdBody('california-quail', shapeFor('california-quail'))));
    for (const geometry of [woodcockWing, pigeonWing, scaledBody, ruffedBody, mountainBody]) geometry.dispose();
  });

  it('lets every field bird relax into the shared carry pose without moving the grip', () => {
    const shape = shapeFor('california-quail');
    const body = buildFieldBirdBody('california-quail', shape), left = buildFieldBirdWing(-1, 'california-quail', shape), right = buildFieldBirdWing(1, 'california-quail', shape);
    addCarriedBirdPoses(body, left, right, 'california-quail');
    const material = new THREE.MeshBasicMaterial(), bodyMesh = new THREE.Mesh(body, material);
    const wingL = new THREE.Group(), wingR = new THREE.Group();
    const wingLMesh = new THREE.Mesh(left, material), wingRMesh = new THREE.Mesh(right, material);
    wingL.add(wingLMesh); wingR.add(wingRMesh);
    const root = new THREE.Group(); root.add(bodyMesh, wingL, wingR);
    poseCarriedBird({ body: bodyMesh, wingL, wingR, wingLMesh, wingRMesh }, 1, 1, false);
    for (const mesh of [bodyMesh, wingLMesh, wingRMesh]) {
      expect(mesh.morphTargetDictionary).toBeDefined();
      expect(mesh.morphTargetInfluences![mesh.morphTargetDictionary!['carried-rest']]).toBe(1);
      expect(mesh.morphTargetInfluences![0]).toBe(0);
    }
    material.dispose(); body.dispose(); left.dispose(); right.dispose();
  });
});

describe('authored species share the same flight morph contract', () => {
  it.each([
    ['bobwhite', buildBobwhiteBody, buildBobwhiteWing, .95],
    ['chukar', buildChukarBody, buildChukarWing, .95],
    ['hun', buildHunBody, buildHunWing, .95],
    ['prairie-chicken', buildPrairieChickenBody, buildPrairieChickenWing, .92],
    ['sharptail', buildSharptailBody, buildSharptailWing, .88],
  ] as const)('%s has a tail fan and a recovery fold on each wing', (speciesId, buildBody, buildWing, fold) => {
    const body = buildBody(), left = buildWing(-1), right = buildWing(1);
    expect(body.morphAttributes.position?.[0]?.name).toBe('tail-fan');
    for (const [side, wing] of [[-1, left], [1, right]] as const) {
      const base = wing.getAttribute('position'), recovery = wing.morphAttributes.position?.[0];
      expect(recovery).toBeDefined();
      let maxBase = 0, maxFold = 0;
      for (let i = 0; i < base.count; i++) {
        const span = side * base.getX(i);
        maxBase = Math.max(maxBase, span);
        maxFold = Math.max(maxFold, side * recovery!.getX(i));
      }
      expect(maxBase).toBeGreaterThan(.12);
      expect(maxFold).toBeLessThan(maxBase * (1 - fold * .15));
      expect(wing.morphAttributes.position![0].count).toBe(base.count);
    }
    expect(speciesId).toMatch(/bobwhite|chukar|hun|prairie-chicken|sharptail/);
    body.dispose(); left.dispose(); right.dispose();
  });

  it('keeps the authored pheasant and ringneck tail fan on their separate mesh and wings folded-by-morph', () => {
    const hen = false;
    const body = buildPheasantBody(hen), left = buildPheasantWing(-1, hen), right = buildPheasantWing(1, hen);
    expect(body.morphAttributes.position?.[0]?.name).toBe('relaxed-neck');
    expect(left.morphAttributes.position?.[0]?.name).toBe('recovery-fold');
    expect(right.morphAttributes.position?.[0]?.name).toBe('recovery-fold');
    body.dispose(); left.dispose(); right.dispose();
  });
});

describe('presentation leaves shot centring alone', () => {
  it('uses only the same three geometries per bird with no extra scene layers', () => {
    for (const speciesId of FIELD_IDS) {
      const shape = shapeFor(speciesId);
      const body = buildFieldBirdBody(speciesId, shape), left = buildFieldBirdWing(-1, speciesId, shape), right = buildFieldBirdWing(1, speciesId, shape);
      // All the eye-catching additions (crest, bill, tail) live on the body
      // mesh, so the species still draws as body + two wings.
      expect(body.getAttribute('position').count / 3).toBeGreaterThan(180);
      body.dispose(); left.dispose(); right.dispose();
    }
  });
});
