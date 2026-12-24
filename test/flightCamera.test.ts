import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FLIGHT_VIEW, FlightCamera, type FlightViewSubject, type FlightViewWorld } from '../src/three/flightCamera';
import { viewCamera } from '../src/three/viewCamera';

const open: FlightViewWorld = { ground: () => 0, clearance: () => .7, solids: () => [] };
const subject = (o: Partial<FlightViewSubject> = {}): FlightViewSubject => ({ x: 0, y: 3, z: 0, heading: 0, quarry: { x: 20, y: 4, z: 0 }, bound: false, ...o });
const dt = 1 / 60;
function screen(rig: FlightCamera, at: { x: number; y: number; z: number }, aspect = 16 / 9): THREE.Vector3 {
  const camera = new THREE.PerspectiveCamera(rig.fov, aspect, .05, 9000);
  camera.position.copy(rig.position); camera.quaternion.copy(rig.quaternion); camera.updateMatrixWorld();
  return new THREE.Vector3(at.x, at.y, at.z).project(camera);
}

describe('the view that goes with the hawk', () => {
  it('rides behind and above the hawk with the quarry ahead in frame', () => {
    const rig = new FlightCamera(), s = subject();
    rig.step(s, open, dt);
    expect(rig.position.x).toBeLessThan(-2); expect(rig.position.y).toBeGreaterThan(s.y);
    const hawk = screen(rig, s), quarry = screen(rig, s.quarry!);
    for (const p of [hawk, quarry]) { expect(Math.abs(p.x)).toBeLessThan(.6); expect(Math.abs(p.y)).toBeLessThan(.6); expect(p.z).toBeLessThan(1); }
  });

  it.each([[16 / 9], [390 / 844]])('holds the hawk in frame through a jinking chase (aspect %f)', aspect => {
    const rig = new FlightCamera();
    let x = 0, z = 0, heading = 0;
    for (let i = 0; i < 60 * 12; i++) {
      const t = i * dt; heading += Math.sin(t * 2.3) * 2.5 * dt; x += Math.cos(heading) * 23 * dt; z += Math.sin(heading) * 23 * dt;
      // The quarry swings right round the hawk, now near, now far.
      const range = 1 + 14 * (1 + Math.sin(t)) / 2, bearing = heading + Math.sin(t * 3.1) * 2.6;
      const s = subject({ x, z, y: 1 + Math.sin(t), heading, quarry: { x: x + Math.cos(bearing) * range, y: 3, z: z + Math.sin(bearing) * range } });
      rig.step(s, open, dt, false, aspect);
      const p = screen(rig, s, aspect);
      expect(Math.abs(p.x)).toBeLessThan(.75); expect(Math.abs(p.y)).toBeLessThan(.75);
      expect(rig.position.y).toBeGreaterThan(.34);
    }
  });

  it('moves smoothly against the hawk however hard it turns, and clears cover', () => {
    const rig = new FlightCamera(), world: FlightViewWorld = { ground: x => Math.sin(x * .05) * 2, clearance: x => x > 40 && x < 80 ? 2.1 : .7,
      solids: () => [{ x: 60, y: .4, radius: .7 }] };
    let previous: THREE.Vector3 | null = null;
    for (let i = 0; i < 60 * 6; i++) {
      const x = i * dt * 20, s = subject({ x, y: world.ground(x, 0) + 1, quarry: { x: x + 9, y: 3, z: 1 } });
      rig.step(s, world, dt);
      const offset = rig.position.clone().sub(new THREE.Vector3(s.x, 0, 0));
      if (previous) expect(offset.distanceTo(previous)).toBeLessThan(.2);
      previous = offset;
      if (Math.abs(rig.position.x - 60) < .4) expect(Math.abs(rig.position.z - .4)).toBeGreaterThan(.9);
    }
  });

  it('draws in side on once the pair is bound, and stays behind them with motion reduced', () => {
    const azimuth = (steady: boolean) => {
      const rig = new FlightCamera();
      for (let i = 0; i < 60; i++) rig.step(subject(), open, dt, steady);
      const s = subject({ y: .3, bound: true, quarry: { x: 0, y: .2, z: 0 } });
      for (let i = 0; i < 180; i++) rig.step(s, open, dt, steady);
      expect(rig.fov).toBeCloseTo(FLIGHT_VIEW.bound.fov, 0);
      return Math.atan2(rig.position.z, -rig.position.x);
    };
    expect(Math.abs(azimuth(false))).toBeGreaterThan(.9);
    expect(Math.abs(azimuth(true))).toBeLessThan(.15);
  });

  it('does nothing to a paused frame', () => {
    const rig = new FlightCamera(); rig.step(subject(), open, dt); rig.step(subject(), open, dt);
    const at = rig.position.clone(); rig.step(subject(), open, 0);
    expect(rig.position.distanceTo(at)).toBeLessThan(1e-9);
  });

  it('is the hunter’s own camera unless a detached view is up', () => {
    const camera = new THREE.PerspectiveCamera(), view = new THREE.PerspectiveCamera();
    expect(viewCamera({ camera })).toBe(camera); expect(viewCamera({ camera, view: null })).toBe(camera); expect(viewCamera({ camera, view })).toBe(view);
  });
});
