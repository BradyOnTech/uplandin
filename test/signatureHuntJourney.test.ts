import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/three/engine';
import type { StorageLike } from '../src/game/career';
import { resetBirdIdsForTest } from '../src/game/birds';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import { signatureHuntQuery, scoreSignatureHunt } from '../src/game/signatureHunt';
import {
  SIGNATURE_HUNT_STAMP_KEY,
  settleSignatureHuntCard,
  type SignatureHuntStampRecord,
} from '../src/game/signatureHuntStamp';
import { resetHuntAssistsForTest } from '../src/three/assistsRuntime';
import { BirdsSystem } from '../src/three/subsystems/birds';
import { GunSystem } from '../src/three/subsystems/gun';
import { Hunt3DSystem } from '../src/three/subsystems/hunt3d';
import { deriveQuailParkingPose } from '../src/three/subsystems/quailEntrances';
import { terrainBlocksShot } from '../src/three/shotVisibility';

vi.mock('../src/audio', () => ({
  playShot: vi.fn(), prepareGunSounds: vi.fn(), unlockAudio: vi.fn(), playActionClick: vi.fn(),
  playWhistle: vi.fn(), playFall: vi.fn(), playPheasantFlush: vi.fn(), playBirdFlush: vi.fn(), playCoveyThunder: vi.fn(),
}));

type FlyingBird = ReturnType<BirdsSystem['airborne']>[number];

function memoryStorage(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  const writes: { key: string; value: string }[] = [];
  const storage: StorageLike = {
    getItem: key => data[key] ?? null,
    setItem: (key, value) => { writes.push({ key, value }); data[key] = value; },
    removeItem: key => { delete data[key]; },
  };
  return { data, writes, storage };
}

/**
 * Drives the actual 3D field systems through ordinary keyboard inputs. The
 * bot sees only what a player can see: the public West Pothole trail, the
 * visible dog (state, heading, world position), the gun's own state and the
 * rendered airborne birds (read-only telemetry for aiming after a real rise).
 * It never reads hidden bird positions or sex, never calls resolveBird/downBird
 * or stepSim, and never writes hunt state. Shot resolution, flight, fall,
 * landing and retrieve all run through the shipped Hunt3D/Birds/Gun pipeline.
 */
function runCardJourney() {
  const search = `?${signatureHuntQuery('home-place')}`;
  const launches = memoryStorage();
  vi.stubGlobal('localStorage', launches.storage);
  vi.stubGlobal('location', { search, href: `http://localhost/index3d.html${search}` });
  const win = Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  vi.stubGlobal('window', win);
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    body: { classList: { contains: () => false, toggle: () => {} } },
    getElementById: () => null,
    querySelector: () => null,
    pointerLockElement: null,
  });
  vi.stubGlobal('document', doc);

  const area = getArea('pheasant-coverts');
  const landscape = new LandscapeModel(area, 'west-track');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, .05, 2000);
  camera.rotation.order = 'YXZ';
  const terrain = { heightAt: (x: number, z: number) => landscape.heightAtWorld(x, z) };
  const eyeHeight = (x: number, z: number) => terrain.heightAt(x, z) + 1.7;
  camera.position.set(0, eyeHeight(0, 40), 40);
  const commands: ('whoa' | 'release' | 'cast' | 'dead')[] = [];
  const player = {
    isRunning: () => false,
    consumeRecall: () => false,
    consumeCommands: () => commands.splice(0),
    setHuntHeading: (_ctx: Ctx, heading: number) => {
      camera.rotation.set(0, -heading - Math.PI / 2, 0, 'YXZ');
      camera.position.y = eyeHeight(camera.position.x, camera.position.z);
      camera.updateMatrixWorld(true);
    },
    setPose: (_ctx: Ctx, x: number, z: number, yawDeg: number, pitchDeg = 0) => {
      camera.position.set(x, eyeHeight(x, z), z);
      camera.rotation.set(THREE.MathUtils.degToRad(pitchDeg), THREE.MathUtils.degToRad(yawDeg), 0, 'YXZ');
      camera.updateMatrixWorld(true);
    },
  };
  const systems: Record<string, unknown> = {};
  const events = new EventTarget();
  const ctx = {
    scene, camera, renderer: { domElement: new EventTarget() }, events, rng: () => .5,
    quality: 'lite', timeOfDay: 'morning', time: 0, fixedAlpha: 1, paused: false,
    get: (id: string) => {
      const system = systems[id];
      if (!system) throw new Error(`subsystem not registered: ${id}`);
      return system;
    },
  } as unknown as Ctx;
  resetBirdIdsForTest();
  resetHuntAssistsForTest();
  systems.player = player;
  systems.terrain = terrain;
  systems.grass = { id: 'grass', launchHeightAt: (x: number, z: number) => terrain.heightAt(x, z) + .9 };
  const hunt = new Hunt3DSystem(landscape);
  systems.hunt3d = hunt;
  hunt.init(ctx);
  const birds = new BirdsSystem();
  systems.birds = birds;
  birds.init(ctx);
  const gun = new GunSystem();
  systems.gun = gun;
  gun.init(ctx);

  // Arrival releases the dog at the tailgate; the hunter walks out from the
  // drop point (world 0,40) as in the live field.
  const drop = hunt.dropPoint();
  const truck = hunt.truckWorld({ x: 0, z: 0 });
  const yaw = deriveQuailParkingPose(area, drop.id)?.yaw ?? -drop.heading;
  const landing = { x: truck.x + Math.sin(yaw) * 3.95, z: truck.z + Math.cos(yaw) * 3.95 };
  expect(hunt.releaseFromTruck(ctx, [{ x: landing.x, z: landing.z, heading: drop.heading }])).toBe(true);
  const route = area.trails.find(trail => trail.id === 'west-pothole-line')!.points
    .map(point => hunt.simToWorld(point.x, point.y, { x: 0, z: 0 }));

  const DT = 1000 / 30, dtS = DT / 1000;
  const key = (code: string, value: string) => {
    win.dispatchEvent(Object.assign(new Event('keydown'), {
      code, key: value, repeat: false, ctrlKey: false, metaKey: false, altKey: false,
    }));
    // The live player subsystem turns these keys into dog commands.
    const command = ({ KeyZ: 'whoa', KeyX: 'release', KeyC: 'cast', KeyV: 'dead' } as
      Record<string, 'whoa' | 'release' | 'cast' | 'dead'>)[code];
    if (command) commands.push(command);
  };
  const lookAt = (x: number, y: number, z: number) => {
    const dx = x - camera.position.x, dy = y - camera.position.y, dz = z - camera.position.z;
    camera.rotation.set(Math.atan2(dy, Math.hypot(dx, dz)), Math.atan2(-dx, -dz), 0, 'YXZ');
    camera.updateMatrixWorld(true);
  };
  const moveToward = (x: number, z: number) => {
    const dx = x - camera.position.x, dz = z - camera.position.z, d = Math.hypot(dx, dz);
    if (d <= .05) return;
    const step = Math.min(2.2 * dtS, d);
    camera.position.x += dx / d * step;
    camera.position.z += dz / d * step;
    camera.position.y = eyeHeight(camera.position.x, camera.position.z);
  };
  const stepFrame = () => {
    ctx.time += dtS;
    ctx.fixedAlpha = 1;
    hunt.fixedUpdate(ctx, DT);
    birds.fixedUpdate(ctx, DT);
    gun.fixedUpdate(ctx, DT);
    gun.update(ctx, dtS);
  };

  // Remington 870, Modified choke, first shell: 14 / 400 rad pattern.
  const SPREAD_RAD = 14 / 400, SHOT_SPEED = 300;
  type Plan = { bird: FlyingBird; range: number; aim: { x: number; y: number; z: number }; safe: boolean; reason: string };
  const planShot = (bird: FlyingBird, flying: readonly FlyingBird[]): Plan => {
    const cam = camera.position;
    const range = Math.hypot(bird.x - cam.x, bird.y - cam.y, bird.z - cam.z);
    const lead = range / SHOT_SPEED + 1 / 60;
    const aim = {
      x: bird.x + bird.velocity.x * lead,
      y: bird.y + bird.velocity.y * lead,
      z: bird.z + bird.velocity.z * lead,
    };
    const dx = aim.x - cam.x, dy = aim.y - cam.y, dz = aim.z - cam.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const dir = { x: dx / len, y: dy / len, z: dz / len };
    let reason = '';
    if (range < 12 || range > 36) reason = 'range';
    else if (bird.airMs < 300) reason = 'reaction';
    else if (terrainBlocksShot(cam, aim, terrain.heightAt)) reason = 'terrain';
    if (!reason) {
      for (const distance of [12, 22, 32]) {
        const x = cam.x + dir.x * distance, y = cam.y + dir.y * distance, z = cam.z + dir.z * distance;
        if (y - terrain.heightAt(x, z) < 1.1 + .2) { reason = 'low'; break; }
      }
    }
    if (!reason) {
      const dog = hunt.dogWorld({ x: 0, z: 0 });
      const dogDy = terrain.heightAt(dog.x, dog.z) + .45 - cam.y;
      const rx = dog.x - cam.x, rz = dog.z - cam.z;
      const along = rx * dir.x + dogDy * dir.y + rz * dir.z;
      const distance = Math.hypot(rx, dogDy, rz);
      const off = Math.sqrt(Math.max(0, distance * distance - along * along));
      if (along > 0 && distance <= 60 && off < 1.2 + along * .035 + .8) reason = 'dog';
    }
    if (!reason) {
      for (const other of flying) {
        if (other.simId === bird.simId) continue;
        const rx = other.x - cam.x, ry = other.y - cam.y, rz = other.z - cam.z;
        const along = rx * dir.x + ry * dir.y + rz * dir.z;
        if (along <= 0 || along >= len - .5) continue;
        const perpendicular = Math.sqrt(Math.max(0, rx * rx + ry * ry + rz * rz - along * along));
        const radius = Math.max(.48, along * Math.tan(SPREAD_RAD));
        if (perpendicular < radius + .5) { reason = 'blocked'; break; }
      }
    }
    return { bird, range, aim, safe: reason === '', reason };
  };

  const stats = {
    ticks: 0, seconds: 0, shots: 0, hits: 0, misses: 0, reloads: 0, dodges: 0,
    sawPoint: false, sawRise: false, sawFlying: false, sawRetrieving: false, sawCarrying: false,
    maxRetrieved: 0, downedTotal: 0, escaped: 0, lastRange: 0, lastSafe: '',
  };
  let leg = 1, aiming = false, holdFire = false, hitThisRise = false;
  let lastShot = -Infinity, shotAt = -Infinity, downedAtShot = 0, lastReload = -Infinity;
  let dodge: { x: number; z: number; until: number } | null = null;
  let fallMark: { x: number; z: number } | null = null;
  let deadSentFor = 0, lastDeadAt = -Infinity;
  let finished = false;
  const MAX_SECONDS = 480;
  try {
    for (let tick = 0; tick < MAX_SECONDS * 30; tick++) {
      stats.ticks = tick + 1;
      stats.seconds = ctx.time;
      const now = ctx.time;
      const state = hunt.huntState();
      const dog = hunt.dog();
      const dogWorld = hunt.dogWorld({ x: 0, z: 0 });
      const airborne = birds.airborne();
      const flying = airborne.filter(bird => bird.status === 'flying');
      const falling = airborne.filter(bird => bird.status === 'falling');
      const downedTotal = state.downed;
      const retrieved = state.dogWork?.[0]?.retrieves ?? 0;
      const pending = Math.max(0, downedTotal - retrieved);
      if (pending === 0) fallMark = null;
      if (falling.length > 0) {
        const bird = falling[falling.length - 1];
        fallMark = { x: bird.x, z: bird.z };
      }
      stats.downedTotal = downedTotal;
      stats.escaped = state.escaped;
      stats.maxRetrieved = Math.max(stats.maxRetrieved, retrieved);
      if (dog.state === 'pointing') stats.sawPoint = true;
      if (birds.isRiseActive() || airborne.length > 0) stats.sawRise = true;
      if (flying.length > 0) stats.sawFlying = true;
      if (dog.state === 'retrieving') stats.sawRetrieving = true;
      if (dog.carryingBirdId !== null) stats.sawCarrying = true;
      if (retrieved >= 3 && pending === 0 && dog.state !== 'retrieving') { finished = true; break; }

      if (shotAt > 0 && now - shotAt > .25) {
        if (downedTotal > downedAtShot) { stats.hits++; holdFire = true; hitThisRise = true; }
        else stats.misses++;
        shotAt = -Infinity;
      }
      if (airborne.length === 0 && !birds.isRiseActive()) { holdFire = false; hitThisRise = false; }
      if (gun.shellsRemaining() === 0 && !gun.isReloading() && downedTotal < 3 && now > lastReload + .4) {
        key('KeyR', 'r'); lastReload = now; stats.reloads++;
      }

      const busy = dog.state === 'retrieving' || dog.carryingBirdId !== null || pending > 0;
      const rising = airborne.length > 0 || birds.isRiseActive();
      let move: { x: number; z: number } | null = null;
      let face: { x: number; y: number; z: number } | null = null;
      if (busy) {
        face = { x: dogWorld.x, y: terrain.heightAt(dogWorld.x, dogWorld.z) + .7, z: dogWorld.z };
      } else if (rising) {
        // Stand for the rise.
      } else if (downedTotal < 3) {
        if (dog.state === 'pointing') {
          move = { x: dogWorld.x + Math.cos(dog.heading) * 11, z: dogWorld.z + Math.sin(dog.heading) * 11 };
        } else if (dog.state === 'tracking') {
          move = { x: dogWorld.x + Math.cos(dog.heading) * 7.5, z: dogWorld.z + Math.sin(dog.heading) * 7.5 };
        } else {
          while (leg < route.length - 1 && Math.hypot(route[leg].x - camera.position.x, route[leg].z - camera.position.z) < 1.5) leg++;
          move = route[Math.min(leg, route.length - 1)];
        }
      }

      if (!holdFire && downedTotal < 3 && flying.length > 0 && !gun.isReloading() && gun.shellsRemaining() > 0) {
        const plans = flying.filter(bird => bird.sex === 'rooster' && bird.airMs > 300).map(bird => planShot(bird, flying));
        const safe = plans.filter(plan => plan.safe).sort((a, b) => a.range - b.range);
        const chosen = safe[0] ?? null;
        if (chosen) {
          if (!aiming) { key('KeyF', 'f'); aiming = true; }
          lookAt(chosen.aim.x, chosen.aim.y, chosen.aim.z);
          if (gun.mountProgress() >= .86 && now - lastShot >= .56) {
            stats.lastRange = chosen.range; stats.lastSafe = chosen.safe ? 'safe' : chosen.reason;
            key('Space', ' ');
            lastShot = now; shotAt = now; downedAtShot = downedTotal; stats.shots++;
          }
        } else if (plans.length > 0) {
          const nearest = plans.sort((a, b) => a.range - b.range)[0];
          const cam = camera.position;
          const dx = nearest.bird.x - cam.x, dz = nearest.bird.z - cam.z, len = Math.hypot(dx, dz) || 1;
          const px = -dz / len, pz = dx / len;
          const dogRel = (dogWorld.x - cam.x) * px + (dogWorld.z - cam.z) * pz;
          const side = dogRel >= 0 ? -1 : 1;
          if (!dodge || now > dodge.until) dodge = { x: cam.x + px * side * 3, z: cam.z + pz * side * 3, until: now + 1.5 };
          if (now < dodge.until) { move = { x: dodge.x, z: dodge.z }; stats.dodges++; }
          if (!aiming) { key('KeyF', 'f'); aiming = true; }
          lookAt(nearest.bird.x, nearest.bird.y, nearest.bird.z);
        }
      }

      if (move) {
        moveToward(move.x, move.z);
        lookAt(move.x, camera.position.y, move.z);
      } else if (face) lookAt(face.x, face.y, face.z);
      const canCallDead = ['quartering', 'tracking', 'heel', 'whoa', 'recalled'].includes(dog.state)
        && dog.carryingBirdId === null;
      if (pending > 0 && fallMark && canCallDead && airborne.length === 0 && !birds.isRiseActive()
        && (deadSentFor !== downedTotal || now - lastDeadAt > 1)) {
        // Heavy cover hid the fall from the pointing dog: send it with the
        // ordinary Dead bird command toward the spot the handler saw it land.
        lookAt(fallMark.x, terrain.heightAt(fallMark.x, fallMark.z) + .05, fallMark.z);
        key('KeyV', 'v');
        deadSentFor = downedTotal; lastDeadAt = now;
      }
      stepFrame();
    }
    stats.seconds = ctx.time;
    expect(finished, JSON.stringify(stats)).toBe(true);
    // End the field session through the same public method the End hunt
    // control calls, then score and settle through the real card helpers.
    hunt.endHunt();
    const score = scoreSignatureHunt('home-place', hunt.huntState())!;
    expect(score, JSON.stringify(stats)).toMatchObject({
      verdict: 'clean-limit', clean: true, settled: true, limit: 3,
      retrievedRoosters: 3, baggedRoosters: 3, hensDowned: 0, overLimit: 0, lostBirds: 0,
      unsafeShots: 0, blemishes: [],
    });
    const stamp = memoryStorage();
    const settlement = settleSignatureHuntCard('home-place', hunt.huntState(), ctx.time, stamp.storage)!;
    const best = Math.round(ctx.time);
    expect(settlement, JSON.stringify(stats)).toMatchObject({
      cardId: 'home-place', persisted: true, savedNow: true, repeated: false, storageNote: null,
      stamp: { cardId: 'home-place', cleanLimits: 1, bestSeconds: best },
      score: { verdict: 'clean-limit', clean: true },
    });
    const writes = stamp.writes.length;
    expect(writes).toBe(1);
    expect(JSON.parse(stamp.data[SIGNATURE_HUNT_STAMP_KEY]) as SignatureHuntStampRecord)
      .toEqual({ version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: best } } });
    expect(settleSignatureHuntCard('home-place', hunt.huntState(), ctx.time, stamp.storage)).toMatchObject({
      persisted: true, savedNow: false, repeated: true, stamp: { cleanLimits: 1, bestSeconds: best },
    });
    expect(stamp.writes).toHaveLength(1);
    // The whole live card launch and play wrote no Quick, Career, kit or challenge saves.
    expect(launches.writes).toEqual([]);
    expect(launches.data).toEqual({});
    expect(stats.shots).toBeGreaterThanOrEqual(3);
    expect(stats.hits).toBe(3);
    expect(stats.sawPoint).toBe(true);
    expect(stats.sawRise).toBe(true);
    expect(stats.sawFlying).toBe(true);
    expect(stats.sawRetrieving).toBe(true);
    expect(stats.sawCarrying).toBe(true);
    expect(stats.maxRetrieved).toBe(3);
    if (process.env.SIGNATURE_JOURNEY_REPORT) {
      writeFileSync(process.env.SIGNATURE_JOURNEY_REPORT, JSON.stringify({ ...stats, verdict: score.verdict, bestSeconds: best }, null, 2));
    }
    return { stats, score, best };
  } finally {
    gun.dispose(ctx);
    birds.dispose(ctx);
    resetHuntAssistsForTest();
    resetBirdIdsForTest();
  }
}

describe('signature hunt live field journey', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shoots, retrieves and ends The Home Place through the real field systems to a clean stamp', () => {
    const { stats } = runCardJourney();
    // A pressed rooster may flush wild now instead of roading for ever, so a
    // limit can take another bird's walk.
    expect(stats.seconds).toBeLessThan(420);
  }, 60_000);
});
