import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { partsOf, PLAIN, timing, trialOrder } from '../src/three/speedTest';
// @ts-expect-error A plain script without types.
import { describe as inWords } from '../scripts/recordings.mjs';

describe('speed test', () => {
  it('runs every trial out and back, never far from the untouched picture', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'], order = trialOrder(ids, 4);
    expect(order).toEqual([PLAIN, 'a', 'b', 'c', 'd', PLAIN, 'e', 'f', PLAIN, 'f', 'e', 'd', 'c', PLAIN, 'b', 'a', PLAIN]);
  });
  it('times by the mean and the middle frame', () => {
    expect(timing('a', 1.234, [10, 20, 60])).toEqual(['a', 1.2, 3, 30, 20]);
    expect(timing('a', 0, [])).toEqual(['a', 0, 0, 0, 0]);
  });
  it('sorts the scene into parts, and what the hunter carries by the hand', () => {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), mesh = (name: string) => Object.assign(new THREE.Mesh(), { name });
    const grass = Object.assign(new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 2), { name: 'Near turf 3,4' });
    camera.add(mesh('Chukar stock')); scene.add(camera, mesh('Chukar near terrain 2,1'), mesh('Cabin'), mesh(''), mesh('Right glove and canvas cuff'), grass);
    expect([...partsOf(scene, camera)].map(([part, objects]) => [part, objects.length]).sort()).toEqual([['everything else', 1], ['ground', 1], ['gun and hands', 2], ['plants and stones', 1], ['sky', 1]]);
  });
  it('says what each thing cost against the picture at that moment, not at the start', () => {
    const text = inWords({ id: '20270102T000000-00000000', part: 1, area: 'chukar-ridge', quality: 'lite', smoothEdges: true, build: 'x', stood: [1, 2, 3, 4], layerColumns: ['layer'], layers: [],
      device: { chip: 'Apple GPU', picture: { width: 1, height: 1, calls: 1, triangles: 1 } },
      timings: [[PLAIN, 0, 9, 30, 30], ['no sky', 5, 9, 25, 25], [PLAIN, 10, 9, 50, 50]] });
    expect(text).toContain('25.0   -15.0  no sky');
  });
});
