import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { holdPhotoCamera, photoFileName, PHOTO_HIGH_M, PHOTO_LOW_M, PHOTO_REACH_M } from '../src/three/photoMode';
import { studyDistance } from '../src/three/subsystems/lens';
import { viewCamera } from '../src/three/viewCamera';

describe('photo mode', () => {
  it('keeps the camera near the hunt, above the ground and out of the sky', () => {
    const ground = (x: number) => x * .1;
    const far = holdPhotoCamera(new THREE.Vector3(500, -40, 0), { x: 10, z: 0 }, ground);
    expect(far.x).toBeCloseTo(10 + PHOTO_REACH_M); expect(far.y).toBeCloseTo(ground(far.x) + PHOTO_LOW_M);
    expect(holdPhotoCamera(new THREE.Vector3(10, 900, 0), { x: 10, z: 0 }, ground).y).toBeCloseTo(1 + PHOTO_HIGH_M);
    expect(holdPhotoCamera(new THREE.Vector3(12, 3, 1), { x: 10, z: 0 }, ground).toArray()).toEqual([12, 3, 1]);
  });
  it('draws from its own camera ahead of the hawk and the hunter, and leaves both alone', () => {
    const [camera, view, photo] = [1, 2, 3].map(() => new THREE.PerspectiveCamera());
    expect(viewCamera({ camera, view, photo })).toBe(photo);
    expect(viewCamera({ camera, view, photo: null })).toBe(view);
    expect(viewCamera({ camera })).toBe(camera);
  });
  it('names a picture by its ground and time, and nothing else', () => {
    expect(photoFileName('quail-fields', new Date(2026, 9, 4, 7, 5, 9))).toBe('uplandin-quail-fields-20261004-070509.jpg');
    expect(photoFileName('../x y', new Date(2026, 0, 1))).toMatch(/^uplandin-xy-\d{8}-\d{6}\.jpg$/);
  });
  it('focuses on a dog in the middle of the view, else on the ground looked at', () => {
    const eye = { x: 0, y: 1.6, z: 0 }, level = { x: 0, y: 0, z: -1 };
    expect(studyDistance(eye, level, { x: 1, y: .5, z: -20 }, 0)).toBeCloseTo(Math.hypot(1, 1.1, 20));
    expect(studyDistance(eye, level, { x: 20, y: .5, z: -5 }, 0)).toBe(60);
    expect(studyDistance(eye, { x: 0, y: -.5, z: -.866 }, null, 0)).toBeCloseTo(3.2);
  });
});
