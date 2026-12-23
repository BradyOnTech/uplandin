import { describe, expect, it } from 'vitest';
import {
  ARRIVAL_DRIFT_DEGREES, ARRIVAL_DRIFT_SECONDS, arrivalCameraPose, arrivalDayLine, arrivalDriftDeg,
  arrivalKitLine, arrivalRegionLabel, HUNT_ARRIVAL_DURATION, sampleHuntArrival, type HuntArrivalSite,
} from '../src/three/huntArrival';

const site: HuntArrivalSite = {
  crateFloor: { x: 3, y: 1.3, z: 2 }, boxThreshold: { x: 3, y: 1.3, z: 2.9 },
  tailgateEdge: { x: 3, y: 1.285, z: 3.38 }, landing: { x: 3, y: .36, z: 4.7 },
  releaseHeading: Math.PI / 2, fieldHeading: Math.PI * 1.95,
};

describe('seekable dog release timeline', () => {
  it('holds the dog inside until both exits are open', () => {
    const initial = sampleHuntArrival(site, 0);
    expect(initial.phase).toBe('anticipating'); expect(initial.crateDoor).toBe(0); expect(initial.tailgate).toBe(0);
    for (let time = 0; time <= 1.02; time += .017) {
      const frame = sampleHuntArrival(site, time);
      expect({ x: frame.dog.x, y: frame.dog.y, z: frame.dog.z }).toEqual(site.crateFloor);
    }
    const release = sampleHuntArrival(site, 1.02);
    expect(release.crateDoor).toBe(1); expect(release.tailgate).toBe(1);
    expect(sampleHuntArrival(site, 1.1).dog.z).toBeGreaterThan(site.crateFloor.z);
  });

  it('crosses the actual sill before hopping off the platform onto the sampled ground', () => {
    const threshold = sampleHuntArrival(site, 1.02 + .5 * .55);
    expect(threshold.dog.x).toBeCloseTo(site.boxThreshold.x, 10);
    expect(threshold.dog.z).toBeCloseTo(site.boxThreshold.z, 10);
    expect(threshold.dog.y).toBeCloseTo(site.boxThreshold.y, 10);
    const takeoff = sampleHuntArrival(site, 1.52), midair = sampleHuntArrival(site, 1.84), landing = sampleHuntArrival(site, 2.16);
    expect(takeoff.dog.z).toBe(site.tailgateEdge.z); expect(takeoff.dog.y).toBe(site.tailgateEdge.y);
    expect(midair.phase).toBe('airborne'); expect(midair.dog.locomotion).toBe('hop');
    expect(midair.dog.y).toBeGreaterThan((site.tailgateEdge.y + site.landing.y) / 2 + .25);
    expect(landing.dog.y).toBe(site.landing.y); expect(landing.dog.z).toBe(site.landing.z);
    expect(sampleHuntArrival(site, 2.31).dog.bodyCompression).toBeGreaterThan(.20);
  });

  it('has continuous pose, hinge, and compression values at every phase boundary', () => {
    for (const time of [.18, .43, .78, 1, 1.02, 1.295, 1.39, 1.52, 2.16, 2.47, 2.48, 3.2]) {
      const before = sampleHuntArrival(site, time - 1e-6), after = sampleHuntArrival(site, time + 1e-6);
      for (const field of ['x', 'y', 'z', 'heading', 'pitch', 'bodyCompression', 'excitement'] as const) {
        expect(Math.abs(after.dog[field] - before.dog[field]), `${time}: ${field}`).toBeLessThan(.0001);
      }
      expect(Math.abs(before.crateDoor - after.crateDoor)).toBeLessThan(.0001);
      expect(Math.abs(before.tailgate - after.tailgate)).toBeLessThan(.0001);
    }
  });

  it('gives skip and natural playback the same grounded, field-facing endpoint', () => {
    const before = JSON.stringify(site);
    const final = sampleHuntArrival(site, HUNT_ARRIVAL_DURATION);
    expect(final).toEqual(sampleHuntArrival(site, Infinity)); expect(final.done).toBe(true); expect(final.phase).toBe('ready');
    expect({ x: final.dog.x, y: final.dog.y, z: final.dog.z }).toEqual(site.landing);
    expect(Math.sin(final.dog.heading - site.fieldHeading)).toBeCloseTo(0, 10);
    expect(Math.cos(final.dog.heading - site.fieldHeading)).toBeCloseTo(1, 10);
    expect(final.dog.bodyCompression).toBeCloseTo(0, 10); expect(final.dog.pitch).toBeCloseTo(0, 10);
    expect(final.crateDoor).toBe(1); expect(final.tailgate).toBe(1);
    expect(JSON.stringify(site)).toBe(before);
    expect(sampleHuntArrival(site, NaN)).toEqual(sampleHuntArrival(site, -1));
  });

  it('reuses output without carrying pose state backward through a seek', () => {
    const output = sampleHuntArrival(site, 1.84), dog = output.dog;
    expect(sampleHuntArrival(site, 3.2, output)).toBe(output); expect(output.dog).toBe(dog);
    expect(sampleHuntArrival(site, 0, output)).toEqual(sampleHuntArrival(site, 0));
    for (let time = 0; time <= HUNT_ARRIVAL_DURATION; time += .01) {
      const frame = sampleHuntArrival(site, time, output);
      for (const value of Object.values(frame.dog).filter(value => typeof value === 'number')) expect(Number.isFinite(value)).toBe(true);
      expect(frame.crateDoor).toBeGreaterThanOrEqual(0); expect(frame.crateDoor).toBeLessThanOrEqual(1);
      expect(frame.tailgate).toBeGreaterThanOrEqual(0); expect(frame.tailgate).toBeLessThanOrEqual(1);
    }
  });
});

describe('arrival camera, drift and copy', () => {
  const heightAt = (x: number, z: number) => .07 * x - .04 * z;

  it('places a hunter-height camera beside the tailgate and shares it with the release', () => {
    const pose = arrivalCameraPose(site, heightAt);
    const sideX = -Math.sin(site.releaseHeading), sideZ = Math.cos(site.releaseHeading);
    const x = site.landing.x + sideX * 3.2 + Math.cos(site.releaseHeading) * 2.5;
    const z = site.landing.z + sideZ * 3.2 + Math.sin(site.releaseHeading) * 2.5;
    expect(pose.x).toBeCloseTo(x, 10); expect(pose.z).toBeCloseTo(z, 10);
    const target = { x: (site.crateFloor.x + site.landing.x) * .5, z: (site.crateFloor.z + site.landing.z) * .5, y: site.crateFloor.y + .15 };
    const yaw = Math.atan2(-(target.x - x), -(target.z - z)) * 180 / Math.PI;
    const pitch = Math.atan2(target.y - (heightAt(x, z) + 1.68), Math.hypot(target.x - x, target.z - z)) * 180 / Math.PI;
    expect(pose.yawDeg).toBeCloseTo(yaw, 10); expect(pose.pitchDeg).toBeCloseTo(pitch, 10);
    expect(arrivalCameraPose(site, heightAt, 1.5).yawDeg).toBeCloseTo(yaw + 1.5, 10);
  });

  it('eases a drift of at most 1.5 degrees over 12 seconds and stays finite', () => {
    expect(arrivalDriftDeg(-1)).toBe(0); expect(arrivalDriftDeg(NaN)).toBe(0); expect(arrivalDriftDeg(0)).toBe(0);
    expect(arrivalDriftDeg(ARRIVAL_DRIFT_SECONDS)).toBeCloseTo(ARRIVAL_DRIFT_DEGREES, 10);
    expect(arrivalDriftDeg(ARRIVAL_DRIFT_SECONDS * 3)).toBeCloseTo(ARRIVAL_DRIFT_DEGREES, 10);
    let last = 0;
    for (let time = 0; time <= ARRIVAL_DRIFT_SECONDS; time += .25) {
      const value = arrivalDriftDeg(time);
      expect(value).toBeGreaterThanOrEqual(last); expect(value).toBeLessThanOrEqual(ARRIVAL_DRIFT_DEGREES + 1e-9);
      last = value;
    }
    expect(arrivalDriftDeg(ARRIVAL_DRIFT_SECONDS / 2)).toBeCloseTo(ARRIVAL_DRIFT_DEGREES / 2, 10);
  });

  it('formats region, day and kit lines from existing state without inventing data', () => {
    expect(arrivalRegionLabel('SOUTHERN PLAINS')).toBe('Southern Plains');
    expect(arrivalRegionLabel('ALDER BOTTOMS')).toBe('Alder Bottoms');
    expect(arrivalDayLine({ entry: 'South Gate', timeOfDay: 'morning', condition: 'mild', windStrength: 'breezy' }))
      .toBe('South Gate · Morning · Mild · Breezy wind');
    expect(arrivalDayLine({ entry: 'West Track', timeOfDay: 'lastlight', condition: 'snow', windStrength: 'calm' }))
      .toBe('West Track · Last light · Snow · Calm wind');
    expect(arrivalKitLine('German Shorthaired Pointer', 'Remington 870 pump')).toBe('German Shorthaired Pointer · Remington 870 pump');
    expect(arrivalKitLine('  ', '')).toBe('');
  });
});
