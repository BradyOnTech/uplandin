import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { getArea, OFFERED_AREA_IDS } from '../src/game/areas';
import { authoredEncounterAnchors } from '../src/game/areaEncounters';
import { resetBirdIdsForTest } from '../src/game/birds';
import { createThreeHuntSetup } from '../src/game/gameplayMode';
import { HUNT_CHALLENGES } from '../src/game/huntChallenge';
import { huntStreamSeed } from '../src/game/huntSeed';
import { LandscapeModel, PROPERTY_PX_TO_M } from '../src/game/landscape';
import { mulberry32 } from '../src/game/math';
import { pheasantBaleRows, pheasantBaleSpacing } from '../src/game/pheasantFeatures';
import { pheasantHomesteadYard, pheasantManagedParcels, pheasantPondRadii, pheasantWestFence } from '../src/game/pheasantHabitat';
import { pheasantFarmFields } from '../src/game/pheasantFarm';
import { getSignatureHunt, signatureHuntQuery } from '../src/game/signatureHunt';
import { pheasantTrackDistance } from '../src/three/subsystems/pheasantLandscape';
import { PheasantScenerySystem } from '../src/three/subsystems/pheasantScenery';
import { PHEASANT_HOMESTEAD_OBSTACLES } from '../src/three/subsystems/pheasantHomestead';
import { PlayerSystem } from '../src/three/subsystems/player';
import { DogObstacleMotion } from '../src/game/dogObstacles';
import type { Ctx } from '../src/three/engine';

vi.mock('../src/audio', () => ({ unlockAudio: vi.fn(), playFootstep: vi.fn() }));

const area = getArea('pheasant-coverts');
const drop = area.dropPoints.find(candidate => candidate.id === 'stock-pond')!;
const route = area.trails.find(trail => trail.id === 'stock-pond-line')!;
const gate = area.landmarks.find(landmark => landmark.id === 'north-field-gate')!;

const stable = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, item) => typeof item === 'function' ? undefined : item));
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex').slice(0, 16);

/** Pre-change SHA-256 prefixes for the two established Cattail entries and
 * The Home Place were captured before the walk-in. Later concurrent field-day
 * work changed the global RNG outcome, so this suite compares the established
 * entries directly against the same geography with only the north-field
 * additions removed, plus exact replay determinism. */

describe('Cattail Coverts north-field walk-in', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('adds Stock Pond as the third entry while keeping old IDs, defaults and hidden maps unchanged', () => {
    expect(OFFERED_AREA_IDS).toEqual(['quail-fields', 'pheasant-coverts', 'sharptail-prairie', 'chukar-ridge']);
    expect(area.dropPoints.map(candidate => candidate.id)).toEqual(['south-gate', 'west-track', 'stock-pond']);
    expect(area.dropPoints.slice(0, 2)).toMatchObject([
      { id: 'south-gate', name: 'South Gate', position: { x: 624.0046631069854, y: 761.265355380252 }, heading: -2.108920215434911, landmarkId: 'south-gate' },
      { id: 'west-track', name: 'West Track', position: { x: 38.503598622977734, y: 372.1358962357044 }, heading: 0.8297317388228023, landmarkId: 'west-gate' },
    ]);
    expect(drop).toMatchObject({ name: 'Stock Pond', position: { x: 1285, y: 26 }, safetyRadius: 48, landmarkId: 'north-field-gate' });
    expect(gate).toMatchObject({ kind: 'fence', position: { x: 1285, y: 6 }, gateHalfWidth: 4.2 });
    expect(area.trails.filter(trail => !trail.placementEntry).map(trail => trail.id)).toEqual([
      'south-slough-line', 'south-headland-flank', 'slough-neck-line', 'homestead-shelterbelt-line',
      'homestead-field-loop', 'west-pothole-line', 'west-harvest-flank', 'homestead-fence-edge',
    ]);
    expect(route.placementEntry).toBe('stock-pond');
    expect(route.points[0]).toBe(drop.position);
    const next = route.points[1], dx = next.x - drop.position.x, dy = next.y - drop.position.y;
    expect((Math.cos(drop.heading) * dx + Math.sin(drop.heading) * dy) / Math.hypot(dx, dy)).toBeCloseTo(1, 12);
    expect(route.points.at(-1)).toEqual(area.trails.find(trail => trail.id === 'homestead-shelterbelt-line')!.points.at(-1));
  });

  it('keeps the new lane dry, outside cover and clear of farm props, with real section-fence crossings', () => {
    const ponds = area.landmarks.filter(landmark => landmark.kind === 'pond');
    const yard = pheasantHomesteadYard(area.landmarks)!;
    const barn = area.landmarks.find(landmark => landmark.id === 'old-homestead')!;
    const bales: { x: number; y: number }[] = [];
    for (const row of pheasantBaleRows(area.world)) {
      const step = pheasantBaleSpacing(row);
      for (let i = 0; i < row.count; i++) bales.push({ x: row.x + Math.cos(row.angle) * step * i, y: row.y + Math.sin(row.angle) * step * i });
    }
    const stock = ponds.find(pond => pond.id === 'area-feature')!;
    const stockRadii = pheasantPondRadii('area-feature');
    const windmill = { x: stock.position.x - stockRadii.rx - 9, y: stock.position.y + stockRadii.rz * .35 };
    let windmillDistance = Infinity;
    let baleDistance = Infinity;
    let crossingX = false, crossingY = false;
    for (let p = 1; p < route.points.length; p++) {
      const a = route.points[p - 1], b = route.points[p], steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 4);
      if ((a.x - 890) * (b.x - 890) < 0) crossingX = true;
      if ((a.y - 300) * (b.y - 300) < 0) crossingY = true;
      for (let n = 0; n <= steps; n++) {
        const x = a.x + (b.x - a.x) * n / steps, y = a.y + (b.y - a.y) * n / steps;
        expect(x).toBeGreaterThan(area.world.x);
        expect(x).toBeLessThan(area.world.x + area.world.w);
        expect(y).toBeGreaterThan(area.world.y);
        expect(y).toBeLessThan(area.world.y + area.world.h);
        expect(area.patches.some(patch => x >= patch.x && x <= patch.x + patch.w && y >= patch.y && y <= patch.y + patch.h)).toBe(false);
        expect(Math.hypot(Math.max(yard.x - x, 0, x - yard.x - yard.w), Math.max(yard.y - y, 0, y - yard.y - yard.h))).toBeGreaterThan(20);
        windmillDistance = Math.min(windmillDistance, Math.hypot(x - windmill.x, y - windmill.y));
        for (const pond of ponds) {
          const { rx, rz } = pheasantPondRadii(pond.id);
          expect(Math.hypot((x - pond.position.x) * PROPERTY_PX_TO_M / rx, (y - pond.position.y) * PROPERTY_PX_TO_M / rz)).toBeGreaterThan(1.2);
        }
        for (const bale of bales) baleDistance = Math.min(baleDistance, Math.hypot(x - bale.x, y - bale.y));
      }
    }
    expect(crossingX).toBe(true);
    expect(crossingY).toBe(true);
    expect(windmillDistance).toBeGreaterThan(10);
    expect(baleDistance).toBeGreaterThan(4);
    const landscape = new LandscapeModel(area);
    for (const point of route.points) {
      const world = landscape.propertyToWorld(point.x, point.y, { x: 0, z: 0 });
      for (const obstacle of PHEASANT_HOMESTEAD_OBSTACLES) {
        const ox = landscape.propertyToWorld(barn.position.x, barn.position.y, { x: 0, z: 0 }).x + obstacle.x;
        const oz = landscape.propertyToWorld(barn.position.x, barn.position.y, { x: 0, z: 0 }).z + obstacle.z;
        expect(Math.hypot(world.x - ox, world.z - oz)).toBeGreaterThan(obstacle.radius + 5);
      }
    }
    // The access lane crosses the section fences; no cut field is erased.
    expect(pheasantManagedParcels(area.landmarks).some(parcel => route.points.some(point =>
      point.x >= parcel.x && point.x <= parcel.x + parcel.w && point.y >= parcel.y && point.y <= parcel.y + parcel.h))).toBe(false);
    expect(pheasantFarmFields(area.world).length).toBe(10);
  });

  it('builds connected, physical gate leaves and fence openings at every route crossing', () => {
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { getElementById: () => null }));
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('location', { search: '' });
    const landscape = new LandscapeModel(area);
    const scenery = new PheasantScenerySystem(landscape);
    const scene = new THREE.Scene();
    const ctx = {
      quality: 'lite', time: 0, paused: false, timeOfDay: 'morning', scene, camera: new THREE.PerspectiveCamera(),
      renderer: { domElement: new EventTarget() }, events: new EventTarget(),
      get: (id: string) => ({
        flora: scenery,
        terrain: { heightAt: (x: number, z: number) => landscape.heightAtWorld(x, z) },
        landmarks: { collisionCircles: () => [] },
        hunt3d: { condition: () => 'mild', coverPatches: () => [] },
      }[id]),
    } as unknown as Ctx;
    scenery.init(ctx);
    const posts = scene.getObjectByName('Farm fence posts') as THREE.InstancedMesh;
    const wires = scene.getObjectByName('Farm fence wires') as THREE.InstancedMesh;
    const leaves = scene.getObjectByName('North field gate leaves') as THREE.InstancedMesh;
    expect(posts).toBeInstanceOf(THREE.InstancedMesh);
    expect(wires).toBeInstanceOf(THREE.InstancedMesh);
    expect(leaves).toBeInstanceOf(THREE.InstancedMesh);
    expect(leaves.count).toBe(10);
    const leafPositions = new THREE.Vector3(), matrix = new THREE.Matrix4();
    for (let i = 0; i < leaves.count; i++) {
      leaves.getMatrixAt(i, matrix); leafPositions.setFromMatrixPosition(matrix);
      expect(Number.isFinite(leafPositions.x) && Number.isFinite(leafPositions.y) && Number.isFinite(leafPositions.z)).toBe(true);
    }
    const property = { x: 0, y: 0 }, world = { x: 0, z: 0 }, position = new THREE.Vector3();
    const postPositions: { x: number; y: number; worldX: number; worldZ: number }[] = [];
    for (let i = 0; i < posts.count; i++) {
      posts.getMatrixAt(i, matrix); position.setFromMatrixPosition(matrix);
      landscape.worldToProperty(position.x, position.z, property);
      postPositions.push({ x: property.x, y: property.y, worldX: position.x, worldZ: position.z });
    }
    const gatePosts = postPositions.filter(post => Math.abs(post.y - gate.position.y) < .05 &&
      (Math.abs(post.x - (gate.position.x - gate.gateHalfWidth!)) < .05 || Math.abs(post.x - (gate.position.x + gate.gateHalfWidth!)) < .05));
    expect(gatePosts).toHaveLength(2);
    expect(gatePosts[0].x).toBeCloseTo(gate.position.x - gate.gateHalfWidth!, 2);
    expect(gatePosts[1].x).toBeCloseTo(gate.position.x + gate.gateHalfWidth!, 2);
    for (const post of postPositions) {
      if (gatePosts.includes(post)) continue;
      expect(Math.abs(post.x - gate.position.x) < gate.gateHalfWidth! && Math.abs(post.y - gate.position.y) < 1).toBe(false);
      expect(pheasantTrackDistance(area, post.x, post.y)).toBeGreaterThanOrEqual(7.5 - 1e-6);
    }
    // Decode the wire instances to prove no wire spans the open gateway and
    // that each gateway post still ties into its neighboring section fence.
    const rotation = new THREE.Quaternion(), scale = new THREE.Vector3(), xAxis = new THREE.Vector3(1, 0, 0);
    const wireEndpoints: { ax: number; ay: number; bx: number; by: number; awx: number; awz: number; bwx: number; bwz: number }[] = [];
    for (let i = 0; i < wires.count; i++) {
      wires.getMatrixAt(i, matrix); matrix.decompose(position, rotation, scale);
      const half = xAxis.clone().applyQuaternion(rotation).multiplyScalar(scale.x * .5);
      const a = position.clone().sub(half), b = position.clone().add(half);
      const pa = landscape.worldToProperty(a.x, a.z, { x: 0, y: 0 }), pb = landscape.worldToProperty(b.x, b.z, { x: 0, y: 0 });
      wireEndpoints.push({ ax: pa.x, ay: pa.y, bx: pb.x, by: pb.y, awx: a.x, awz: a.z, bwx: b.x, bwz: b.z });
      if (Math.abs(pa.y - gate.position.y) < 2 && Math.abs(pb.y - gate.position.y) < 2) {
        expect(Math.min(pa.x, pb.x) < gate.position.x && Math.max(pa.x, pb.x) > gate.position.x).toBe(false);
      }
    }
    for (const post of gatePosts) {
      expect(wireEndpoints.some(wire => Math.hypot((wire.ax - post.x) * PROPERTY_PX_TO_M, (wire.ay - post.y) * PROPERTY_PX_TO_M) < .15
        || Math.hypot((wire.bx - post.x) * PROPERTY_PX_TO_M, (wire.by - post.y) * PROPERTY_PX_TO_M) < .15)).toBe(true);
    }
    const circles = scenery.collisionCircles();
    for (const post of gatePosts) expect(circles.some(circle => Math.hypot(circle.x - post.worldX, circle.z - post.worldZ) < .05)).toBe(true);
    // Both gate leaves are continuous to a walker (player radius .32 m).
    const worldAt = (px: number, py: number): THREE.Vector3 => {
      const at = landscape.propertyToWorld(px, py, { x: 0, z: 0 });
      return new THREE.Vector3(at.x, landscape.heightAtWorld(at.x, at.z), at.z);
    };
    for (const side of [-1, 1] as const) {
      const hinge = worldAt(gate.position.x + side * gate.gateHalfWidth!, gate.position.y);
      const tip = worldAt(gate.position.x + side * gate.gateHalfWidth!, gate.position.y + gate.gateHalfWidth!);
      for (let step = 1; step < 16; step++) {
        const t = step / 16, x = hinge.x + (tip.x - hinge.x) * t, z = hinge.z + (tip.z - hinge.z) * t;
        expect(circles.some(circle => Math.hypot(circle.x - x, circle.z - z) < circle.radius + .32), `leaf ${side} at ${t}`).toBe(true);
      }
    }
    // Solid posts and gate leaves stop shots, while the open gateway stays
    // clear to a shot through the middle of the opening.
    const leftPost = worldAt(gate.position.x - gate.gateHalfWidth!, gate.position.y);
    expect(scenery.blocksShot(
      { x: leftPost.x - 2, y: leftPost.y + .8, z: leftPost.z },
      { x: leftPost.x + 2, y: leftPost.y + .8, z: leftPost.z },
    )).toBe(true);
    const leafEdge = worldAt(gate.position.x - gate.gateHalfWidth!, gate.position.y + gate.gateHalfWidth!);
    expect(scenery.blocksShot(
      { x: leafEdge.x - 2, y: leafEdge.y + .7, z: leafEdge.z },
      { x: leafEdge.x + 2, y: leafEdge.y + .7, z: leafEdge.z },
    )).toBe(true);
    const openBefore = worldAt(gate.position.x, gate.position.y - 3);
    const openAfter = worldAt(gate.position.x, gate.position.y + 5);
    const openY = worldAt(gate.position.x, gate.position.y).y + .8;
    expect(scenery.blocksShot(
      { x: openBefore.x, y: openY, z: openBefore.z },
      { x: openAfter.x, y: openY, z: openAfter.z },
    )).toBe(false);

    // The hunter walks cleanly through the middle of the open gateway, but
    // each swung-open leaf blocks a northbound walker on its line.
    const player = new PlayerSystem(landscape);
    player.init(ctx);
    const walkNorth = (startX: number, startY: number, ticks: number) => {
      const start = worldAt(startX, startY);
      player.setPose(ctx, start.x, start.z, 0, 0, 0);
      window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }));
      for (let tick = 0; tick < ticks; tick++) player.update(ctx, .1);
      window.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyW' }));
      return landscape.worldToProperty(ctx.camera.position.x, ctx.camera.position.z, { x: 0, y: 0 });
    };
    const hunterThroughGate = walkNorth(gate.position.x, 22, 70);
    expect(hunterThroughGate.x).toBeCloseTo(gate.position.x, 2);
    expect(hunterThroughGate.y).toBeLessThan(gate.position.y - .5);
    for (const side of [-1, 1] as const) {
      const stopped = walkNorth(gate.position.x + side * gate.gateHalfWidth!, 16, 45);
      expect(stopped.y, `hunter leaf ${side}`).toBeGreaterThan(gate.position.y + gate.gateHalfWidth!);
    }
    player.dispose();

    // The dog's own obstacle motion clears the open gateway without a detour
    // and stays outside every solid circle while it works around a leaf.
    const dogObstacles = circles.map(circle => {
      const propertyAt = landscape.worldToProperty(circle.x, circle.z, { x: 0, y: 0 });
      return { x: propertyAt.x, y: propertyAt.y, radius: circle.radius / PROPERTY_PX_TO_M };
    });
    const dogCenter = { x: gate.position.x, y: 22 };
    const dogTravel = new DogObstacleMotion().move(dogCenter, -Math.PI / 2, 18, dogObstacles, .3);
    expect(dogTravel).toBeCloseTo(-Math.PI / 2, 10);
    expect(dogCenter.x).toBeCloseTo(gate.position.x, 6);
    expect(dogCenter.y).toBeCloseTo(4, 6);
    for (const obstacle of dogObstacles) {
      const nearestY = Math.max(4, Math.min(22, obstacle.y));
      expect(Math.hypot(obstacle.x - gate.position.x, obstacle.y - nearestY)).toBeGreaterThanOrEqual(obstacle.radius + .3 - 1e-6);
    }
    for (const side of [-1, 1] as const) {
      const start = { x: gate.position.x + side * gate.gateHalfWidth!, y: 16 };
      const dog = { ...start };
      const motion = new DogObstacleMotion();
      for (let step = 0; step < 40; step++) {
        motion.move(dog, -Math.PI / 2, .2, dogObstacles, .3);
        for (const obstacle of dogObstacles) {
          expect(Math.hypot(dog.x - obstacle.x, dog.y - obstacle.y)).toBeGreaterThanOrEqual(obstacle.radius + .3 - .03);
        }
      }
      expect(Math.abs(dog.x - start.x), `dog detours around leaf ${side}`).toBeGreaterThan(.05);
    }
    scenery.dispose(ctx);
  });

  it('keeps established Cattail anchors and The Home Place unchanged after adding the north-field entry', () => {
    const legacy = {
      ...area,
      dropPoints: area.dropPoints.slice(0, 2),
      trails: area.trails.slice(0, -1),
      landmarks: area.landmarks.slice(0, -1),
    };
    expect(legacy.dropPoints.map(candidate => candidate.id)).toEqual(['south-gate', 'west-track']);
    expect(legacy.trails.map(trail => trail.id)).toEqual([
      'south-slough-line', 'south-headland-flank', 'slough-neck-line', 'homestead-shelterbelt-line',
      'homestead-field-loop', 'west-pothole-line', 'west-harvest-flank', 'homestead-fence-edge',
    ]);
    expect(legacy.landmarks.map(landmark => landmark.id)).not.toContain('north-field-gate');
    expect(area.landmarks.at(-1)?.id).toBe('north-field-gate');
    const seeds = [1, 2, 7, 41, 42, 3520, 1184004868, 20261220];
    for (const dropId of ['south-gate', 'west-track'] as const) for (const challenge of ['relaxed', 'balanced', 'wild'] as const) for (const seed of seeds) {
      const salt = dropId === 'west-track' ? 0x4a9f : 0x17c3;
      const context = { timeOfDay: 'morning' as const, week: undefined, condition: 'mild' as const };
      const spacing = HUNT_CHALLENGES[challenge].spacing;
      const current = authoredEncounterAnchors(area, dropId, mulberry32(huntStreamSeed(seed, 0xa11c0a ^ salt)), spacing, context);
      const withoutNorthField = authoredEncounterAnchors(legacy, dropId, mulberry32(huntStreamSeed(seed, 0xa11c0a ^ salt)), spacing, context);
      expect(current.length, `${dropId}|${challenge}|${seed}`).toBeGreaterThan(0);
      expect(current, `${dropId}|${challenge}|${seed} anchors`).toEqual(withoutNorthField);

      const url = `?area=pheasant-coverts&drop=${dropId}&challenge=${challenge}&seed=${seed}&tod=morning&weather=mild`;
      resetBirdIdsForTest();
      const first = createThreeHuntSetup(url, () => 0.5, null);
      resetBirdIdsForTest();
      const replay = createThreeHuntSetup(url, () => 0.5, null);
      const snapshot = (setup: ReturnType<typeof createThreeHuntSetup>) => digest({
        birds: setup.hunt.birds, hunterPos: setup.hunt.hunterPos, dogsPos: setup.hunt.dogsPos,
        wind: setup.hunt.wind, windStrength: setup.hunt.windStrength, condition: setup.hunt.condition,
        seed: setup.seed, challenge: setup.challenge, area: setup.area.id,
      });
      expect(snapshot(replay), `${dropId}|${challenge}|${seed} replay`).toBe(snapshot(first));
    }
    const fixed = getSignatureHunt('home-place');
    expect(fixed).toMatchObject({
      id: 'home-place', areaId: 'pheasant-coverts', dropPointId: 'west-track',
      month: 'November', timeOfDay: 'morning', condition: 'frost', windStrength: 'breezy',
      challenge: 'balanced', seed: 3520, breedId: 'gsp', level: 4, gunId: 'remington-870',
      kit: 'seasoned', dogRange: 'medium', speciesId: 'ringneck', birdCount: 20,
    });
    const cardUrl = `?${signatureHuntQuery('home-place')}`;
    resetBirdIdsForTest();
    const card = createThreeHuntSetup(cardUrl, () => 0.5, null);
    resetBirdIdsForTest();
    const cardReplay = createThreeHuntSetup(cardUrl, () => 0.5, null);
    expect(card.area.id).toBe('pheasant-coverts');
    expect(card.hunt.dropPointId).toBe('west-track');
    expect(card.seed).toBe(3520);
    expect(card.challenge).toBe('balanced');
    expect((card.hunt as any).condition).toBe('frost');
    expect(digest({ ...cardReplay.hunt, area: cardReplay.area.id, seed: cardReplay.seed, challenge: cardReplay.challenge }))
      .toBe(digest({ ...card.hunt, area: card.area.id, seed: card.seed, challenge: card.challenge }));
  });

  it('gives Stock Pond fair dry starts across seeds and challenges without moving birds to the truck', () => {
    const seeds = [1, 2, 7, 41, 42, 3520, 1184004868, 20261220];
    const seen = new Set<string>();
    for (const challenge of ['relaxed', 'balanced', 'wild']) for (const seed of seeds) {
      const setup = createThreeHuntSetup(`?area=pheasant-coverts&drop=stock-pond&challenge=${challenge}&seed=${seed}&tod=morning&weather=mild`, () => 0.5, null);
      expect(setup.area.id).toBe('pheasant-coverts');
      expect(setup.hunt.dropPointId).toBe('stock-pond');
      expect(setup.hunt.hunterPos).toEqual(drop.position);
      expect(setup.hunt.birds.length).toBeGreaterThan(0);
      const groups = new Map<number, { x: number; y: number; count: number }>();
      for (const bird of setup.hunt.birds) {
        expect(['ringneck', 'hun']).toContain(bird.speciesId);
        expect(Math.hypot(bird.pos.x - drop.position.x, bird.pos.y - drop.position.y)).toBeGreaterThanOrEqual(drop.safetyRadius);
        for (const pond of area.landmarks.filter(landmark => landmark.kind === 'pond')) {
          const { rx, rz } = pheasantPondRadii(pond.id);
          expect(Math.hypot((bird.pos.x - pond.position.x) * PROPERTY_PX_TO_M / rx, (bird.pos.y - pond.position.y) * PROPERTY_PX_TO_M / rz)).toBeGreaterThan(1.15);
        }
        const group = groups.get(bird.coveyId) ?? { x: 0, y: 0, count: 0 };
        group.x += bird.pos.x; group.y += bird.pos.y; group.count++;
        groups.set(bird.coveyId, group);
      }
      const centers = [...groups.values()].map(group => ({ x: group.x / group.count, y: group.y / group.count }));
      const ahead = centers.map(center => {
        const dx = center.x - drop.position.x, dy = center.y - drop.position.y;
        return { distance: Math.hypot(dx, dy), ahead: dx * Math.cos(drop.heading) + dy * Math.sin(drop.heading) };
      }).filter(center => center.ahead > 0).sort((a, b) => a.distance - b.distance)[0];
      expect(ahead, `${challenge}|${seed}`).toBeDefined();
      expect(ahead.distance).toBeGreaterThanOrEqual(64);
      expect(ahead.distance).toBeLessThanOrEqual(260);
      expect(ahead.ahead).toBeGreaterThan(40);
      seen.add(JSON.stringify(setup.hunt.birds.map(bird => [bird.speciesId, Math.round(bird.pos.x * 10), Math.round(bird.pos.y * 10)])));
    }
    expect(seen.size).toBeGreaterThan(1);
    // Same URL and seed repeat exactly; each hunt in the game starts bird IDs
    // from one, so reset that test-only counter between fresh page runs.
    resetBirdIdsForTest();
    const first = createThreeHuntSetup('?area=pheasant-coverts&drop=stock-pond&challenge=balanced&seed=42&tod=morning&weather=mild', mulberry32(9), null);
    resetBirdIdsForTest();
    const again = createThreeHuntSetup('?area=pheasant-coverts&drop=stock-pond&challenge=balanced&seed=42&tod=morning&weather=mild', mulberry32(9), null);
    expect(JSON.stringify(again.hunt.birds)).toBe(JSON.stringify(first.hunt.birds));
  });

  it('keeps the north field route off the west pothole fence and out of the old fixed West Track choreography', () => {
    const fence = pheasantWestFence(area.landmarks);
    expect(fence).toHaveLength(2);
    const westRoute = area.trails.find(trail => trail.id === 'west-pothole-line')!;
    expect(westRoute.points[0]).toBe(area.dropPoints[1].position);
    expect(route.points[0]).toBe(drop.position);
    expect(route.points.some(point => Math.hypot(point.x - gate.position.x, point.y - gate.position.y) < 1)).toBe(false);
    // The old defaults remain the opening pair, and the added route is last.
    expect(area.trails.at(-1)).toBe(route);
  });
});
