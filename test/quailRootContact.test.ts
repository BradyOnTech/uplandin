import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import { Cover, CoverMap, type CoverSite } from '../src/three/groundKit/coverMap';
import { coverMapFor } from '../src/three/groundKit/coverRecipes';
import {
  coverSurfaceDeclarations, coverSurfaceFragment, coverSurfaceTexture, coverSurfaceUniforms,
} from '../src/three/groundKit/coverSurface';
import {
  groundKitColors, groundKitRootContact, groundKitStyle, groundKitSurface, groundKitWoody, siteWoody,
  type GroundWoody, type SitePlant,
} from '../src/three/groundKit/groundKit';
import {
  ROOT_CONTACT_CORE_M, buildRootContactField, rootContactTuning, sampleRootContact,
} from '../src/three/groundKit/rootContact';
import { deriveQuailEntrances } from '../src/three/subsystems/quailEntrances';
import { quailTrackDistanceAt } from '../src/three/subsystems/quailTracks';
import { PROPERTY_PX_TO_M } from '../src/game/worldUnits';
import type { WoodySpecies } from '../src/three/groundKit/woodyKit';

const QUAIL = getArea('quail-fields');
const routeDistance = (x: number, y: number) => quailTrackDistanceAt(QUAIL, x, y, 16) * PROPERTY_PX_TO_M;

/** The exact lone sites the vista and tree review views look at. */
const TARGETS = [
  { prop: [626.83, 45.20], species: 'mesquite' as const, minSample: .55 },
  { prop: [645.28, 44.48], species: 'mesquite' as const, minSample: .55 },
  { prop: [675.35, 50.35], species: 'mesquite' as const, minSample: .55 },
  { prop: [498.66, 522.77], species: 'hackberry' as const, minSample: .65 },
] as const;

const nearSite = (map: CoverMap, x: number, y: number) => {
  let best: { site: CoverSite; d: number } | null = null;
  for (const site of map.sites) {
    const d = Math.hypot(site.x - x, site.y - y);
    if (d < 2.5 && (!best || d < best.d)) best = { site, d };
  }
  return best?.site ?? null;
};

describe('Quail root-contact field', () => {
  it('keeps every species tuning bounded and wider than the cell-centre core', () => {
    const species: WoodySpecies[] = ['buckbrush', 'chokecherry', 'buffaloberry', 'wild-rose', 'sand-plum', 'shinnery',
      'sand-sage', 'mesquite', 'hackberry', 'elm', 'cottonwood'];
    for (const name of species) for (const h of [0, .5, 1.15, 2.4, 4.8, 8, 16.5]) {
      const tune = rootContactTuning(name, h);
      expect(Number.isFinite(tune.radius) && Number.isFinite(tune.strength) && Number.isFinite(tune.coreRadius) && Number.isFinite(tune.haloStrength)).toBe(true);
      expect(tune.coreRadius).toBeGreaterThan(ROOT_CONTACT_CORE_M);
      expect(tune.radius).toBeGreaterThan(tune.coreRadius);
      expect(tune.radius).toBeLessThanOrEqual(5.6);
      expect(tune.strength).toBeGreaterThan(.7);
      expect(tune.strength).toBeLessThanOrEqual(.98);
      expect(tune.haloStrength).toBeGreaterThan(.2);
      expect(tune.haloStrength).toBeLessThan(tune.strength);
    }
    expect(rootContactTuning('sand-sage', .55).radius).toBeGreaterThanOrEqual(2.2);
    expect(rootContactTuning('sand-sage', 1.15).radius).toBeLessThan(3.5);
    expect(rootContactTuning('mesquite', 3).radius).toBeGreaterThan(rootContactTuning('sand-sage', 1).radius);
    expect(rootContactTuning('mesquite', 4.8).radius).toBeLessThan(4.9); // safe inside min root-track clearance
    expect(rootContactTuning('hackberry', 8).radius).toBeGreaterThan(rootContactTuning('mesquite', 3).radius);
    expect(rootContactTuning('hackberry', 8).radius).toBeLessThan(5.8);
    // The broad halo is deliberately much wider and softer than the dark core.
    const tree = rootContactTuning('mesquite', 3.5);
    expect(tree.radius).toBeGreaterThan(tree.coreRadius * 1.8);
    expect(tree.haloStrength).toBeLessThan(tree.strength * .5);
  });

  it('sits the three vista mesquites and the large hackberry into the soil, deterministically and bounded', () => {
    const landscape = new LandscapeModel(QUAIL, 'south-gate');
    const map = coverMapFor(landscape)!, woody = groundKitWoody('quail-fields')!;
    const world = QUAIL.world;
    const inside = (x: number, y: number) => x >= world.x && x <= world.x + world.w && y >= world.y && y <= world.y + world.h;
    const first = buildRootContactField(map, woody, siteWoody, inside, routeDistance);
    const second = buildRootContactField(map, woody, siteWoody, inside, routeDistance);
    expect(Array.from(first)).toEqual(Array.from(second));
    expect(first).toHaveLength(map.cols * map.rows);

    let nonzero = 0, max = 0;
    for (let i = 0; i < first.length; i++) {
      if (first[i]) nonzero++;
      if (first[i] > max) max = first[i];
      // Dense creek timber, shrub thickets and water never take contact.
      if (map.cls[i] === Cover.tree || map.cls[i] === Cover.shrub || map.cls[i] === Cover.water) {
        expect(first[i], `dense cell ${i} should stay clear`).toBe(0);
      }
    }
    expect(nonzero).toBeGreaterThan(8000);
    expect(nonzero).toBeLessThan(first.length * .08);
    expect(max).toBeGreaterThan(220);
    expect(max).toBeLessThanOrEqual(Math.round(.98 * 255));

    // Every drawn, open-ground root, used for both the support bound and
    // picking a genuinely empty direction for the zero-outside check.
    const roots: { x: number; y: number }[] = [];
    const trees = new Set(woody.trees ?? []);
    for (const site of map.sites) {
      if (!trees.has(site.group) && !inside(site.x, site.y)) continue;
      const cls = map.cls[map.index(site.x, site.y)];
      if (cls === Cover.tree || cls === Cover.shrub || cls === Cover.water) continue;
      if (siteWoody(site, woody)) roots.push(site);
    }

    // Exact target roots: a stable, visible peak at the root, zero well outside.
    for (const target of TARGETS) {
      const site = nearSite(map, target.prop[0], target.prop[1]);
      expect(site, `missing target root near ${target.prop}`).not.toBeNull();
      const plant = siteWoody(site!, woody)!;
      expect(plant.species).toBe(target.species);
      expect(map.cls[map.index(site!.x, site!.y)]).toBe(Cover.short);
      const tune = rootContactTuning(plant.species, plant.height);
      const cellValue = first[map.index(site!.x, site!.y)] / 255;
      // Root lies within the flat core of its containing cell centre, so the
      // stored texel reaches the full tuned strength.
      expect(cellValue).toBeCloseTo(tune.strength, 2);
      const atRoot = sampleRootContact(first, map, site!.x, site!.y);
      expect(atRoot).toBeGreaterThan(target.minSample);
      expect(atRoot).toBeGreaterThan(tune.strength * .88);
      expect(atRoot).toBeLessThanOrEqual(tune.strength + 1 / 255);
      // A tighter dark core gives way to a broad soft halo, then exactly zero.
      const at2m = sampleRootContact(first, map, site!.x + 2 / .9144, site!.y);
      const at4m = sampleRootContact(first, map, site!.x + 4 / .9144, site!.y);
      expect(at2m).toBeGreaterThan(0.2);
      expect(at2m).toBeLessThan(atRoot);
      expect(at4m).toBeLessThan(at2m);
      expect(at4m).toBeGreaterThanOrEqual(0);
      expect(tune.radius).toBeGreaterThan(tune.coreRadius);
      expect(tune.haloStrength).toBeLessThan(tune.strength);
      // Beyond the radius plus a cell of bilinear reach, exactly zero in a
      // direction clear of every other root (broader halos can overlap).
      const farYards = tune.radius / .9144 + map.cell * 2;
      let farPoint: { x: number; y: number } | null = null;
      for (let k = 0; k < 24 && !farPoint; k++) {
        const angle = k * Math.PI / 12;
        const x = site!.x + Math.cos(angle) * farYards, y = site!.y + Math.sin(angle) * farYards;
        if (roots.every(r => (Math.abs(r.x - site!.x) < 1e-6 && Math.abs(r.y - site!.y) < 1e-6)
          || Math.hypot(r.x - x, r.y - y) * .9144 > 8)) farPoint = { x, y };
      }
      expect(farPoint, `no clear far sample direction for ${target.prop}`).not.toBeNull();
      expect(sampleRootContact(first, map, farPoint!.x, farPoint!.y)).toBe(0);
    }

    // Every non-zero cell is within the largest root radius of a real drawn,
    // open-ground root: no stray pools on empty dirt.
    const maxRadius = 5.6;
    for (let r = 0; r < map.rows; r++) for (let c = 0; c < map.cols; c++) {
      if (!first[r * map.cols + c]) continue;
      const x = map.x0 + (c + .5) * map.cell, y = map.y0 + (r + .5) * map.cell;
      let near = Infinity;
      for (const root of roots) {
        const d = Math.hypot(root.x - x, root.y - y) * .9144;
        if (d < near) near = d;
      }
      expect(near, `contact cell ${c},${r} has no root within its radius`).toBeLessThanOrEqual(maxRadius + 1e-9);
    }

    // Tracks, entrances, clearings and drop points stay completely clear.
    const routes: (readonly { x: number; y: number }[])[] = [];
    for (const trail of QUAIL.trails) routes.push(trail.points);
    for (const entrance of deriveQuailEntrances(QUAIL)) routes.push(entrance.centerline);
    for (const route of routes) for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i], steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
      for (let s = 0; s <= steps; s++) {
        const x = a.x + (b.x - a.x) * s / steps, y = a.y + (b.y - a.y) * s / steps;
        expect(sampleRootContact(first, map, x, y), `route contact at ${x.toFixed(1)},${y.toFixed(1)}`).toBe(0);
      }
    }
    for (const drop of QUAIL.dropPoints) expect(sampleRootContact(first, map, drop.position.x, drop.position.y)).toBe(0);
  });

  it('skips dense sites, outside lone brush and never adds overlap past the max', () => {
    const map = new CoverMap({ x: 0, y: 0, w: 40, h: 40 }, 0, 2);
    map.cls.fill(Cover.short);
    map.cls[map.index(11, 11)] = Cover.tree;
    map.cls[map.index(21, 21)] = Cover.shrub;
    map.sites.push(
      { x: 11, y: 11, group: 0 }, // creek tree in dense tree cover: skip
      { x: 21, y: 21, group: 0 }, // tree in shrub thicket: skip
      { x: 31, y: 31, group: 1 }, // open mesquite inside: include
      { x: 39, y: 39, group: 1 }, // lone brush outside the fence: skip
    );
    const woody: GroundWoody = {
      shrubs: {},
      sites: {
        0: [{ species: 'cottonwood', weight: 1, height: [12, 12] }],
        1: [{ species: 'mesquite', weight: 1, height: [3, 3] }],
      },
      trees: [0],
    };
    const plant = (site: CoverSite): SitePlant => {
      const entry = woody.sites![site.group][0];
      return { species: entry.species, height: entry.height[0], yaw: 0, aspect: 1, depth: 1, shade: 1 };
    };
    const inside = (x: number, y: number) => x <= 35 && y <= 35;
    const field = buildRootContactField(map, woody, plant, inside);
    expect(field[map.index(11, 11)]).toBe(0);
    expect(field[map.index(21, 21)]).toBe(0);
    expect(field[map.index(39, 39)]).toBe(0);
    expect(field[map.index(31, 31)]).toBe(Math.round(rootContactTuning('mesquite', 3).strength * 255));
    // Overlapping roots saturate at the strongest root, never sum.
    map.sites.push({ x: 31.2, y: 31.2, group: 1 });
    const overlap = buildRootContactField(map, woody, plant, inside);
    expect(Math.max(...overlap)).toBe(Math.round(rootContactTuning('mesquite', 3).strength * 255));
  });
});

describe('Quail root-contact surface integration', () => {
  it('packs contact into unused floor alpha with unchanged sampler counts and filtered cell-centred UVs', () => {
    const landscape = new LandscapeModel(QUAIL, 'south-gate');
    const map = coverMapFor(landscape)!, contact = groundKitRootContact(landscape)!;
    expect(contact).toHaveLength(map.cols * map.rows);
    expect(groundKitRootContact(landscape, map)).toBe(contact);

    const surface = groundKitSurface(landscape, 'high')!;
    const floor = surface.uniforms.uCoverFloor!.value, cover = surface.uniforms.uCoverMap.value;
    expect(floor.image.width).toBe(map.cols); expect(floor.image.height).toBe(map.rows);
    expect(cover.image.width).toBe(map.cols); expect(cover.image.height).toBe(map.rows);
    expect(floor.magFilter).toBe(THREE.LinearFilter);
    expect(floor.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(floor.generateMipmaps).toBe(true);
    expect(floor.flipY).toBe(false);
    expect(floor.wrapS).toBe(THREE.ClampToEdgeWrapping); expect(floor.wrapT).toBe(THREE.ClampToEdgeWrapping);
    expect(surface.uniforms.uCoverRect.value.toArray()).toEqual([map.x0, map.y0, map.cols * map.cell, map.rows * map.cell]);
    const floorData = floor.image.data as Uint8Array, coverData = cover.image.data as Uint8Array;
    const floorAlpha = new Uint8Array(contact.length), coverAlpha = new Uint8Array(contact.length);
    for (let i = 0; i < contact.length; i++) {
      // Alpha is contact; canopy alpha keeps density; RGB is untouched data.
      floorAlpha[i] = floorData[i * 4 + 3];
      coverAlpha[i] = coverData[i * 4 + 3];
    }
    expect(floorAlpha).toEqual(contact);
    expect(coverAlpha).toEqual(map.density);
    // The unused alpha on a floor map defaults to zero (no contact), never density.
    const field = groundKitColors(landscape)!;
    expect(Array.from((coverSurfaceTexture(field, 'floor').image.data as Uint8Array).filter((_, i) => i % 4 === 3)).every(v => v === 0)).toBe(true);
    const bare = coverSurfaceUniforms(field, [10, 70], undefined, contact);
    expect((bare.uCoverFloor!.value.image.data as Uint8Array)[3]).toBe(contact[0]);

    // Same contact on High and Lite; no new sampler or texture read.
    const lite = groundKitSurface(landscape, 'lite')!;
    expect(lite.fragment).toBe(surface.fragment);
    expect(lite.declarations).toBe(surface.declarations);
    expect(Array.from((lite.uniforms.uCoverFloor!.value.image.data as Uint8Array).filter((_, i) => i % 4 === 3)))
      .toEqual(Array.from(contact));
    expect(surface.declarations.match(/uniform sampler2D/g)).toHaveLength(2);
    expect(surface.fragment.match(/texture2D\(/g)).toHaveLength(2);
    expect(surface.fragment.match(/coverFloorSample\.a/g)).toHaveLength(1); // contact use
    expect(surface.fragment.match(/coverRootContact/g)).toHaveLength(3); // declaration, noise multiply, tint use
    expect(surface.fragment).toContain('coverRootBreak');
    expect(surface.fragment).toContain('min(1.0, coverRootContact)');
    expect(surface.fragment.indexOf('coverRootContact = coverFloorSample.a')).toBeGreaterThan(surface.fragment.indexOf('vec3 coverBase'));
    expect(surface.fragment.indexOf('coverRootContact = coverFloorSample.a')).toBeLessThan(surface.fragment.indexOf('groundDetail(coverBase'));
    expect(surface.fragment.indexOf('coverBase *= mix')).toBeLessThan(surface.fragment.indexOf('groundDetail(coverBase'));
  });

  it('leaves non-Quail shaders, sampler ceilings and cover textures untouched', () => {
    expect(coverSurfaceDeclarations(false).match(/uniform sampler2D/g)).toHaveLength(1);
    expect(coverSurfaceDeclarations(true).match(/uniform sampler2D/g)).toHaveLength(2);
    expect(coverSurfaceFragment(false)).not.toContain('coverRootContact');
    expect(coverSurfaceFragment(false)).not.toContain('uCoverFloor');
    expect(coverSurfaceFragment(false).match(/texture2D\(/g)).toHaveLength(1);
    for (const areaId of ['sharptail-prairie', 'pheasant-coverts']) {
      const landscape = new LandscapeModel(getArea(areaId), 'south-gate');
      expect(groundKitStyle(areaId, null)).toBe('masses');
      expect(groundKitRootContact(landscape)).toBeUndefined();
      const surface = groundKitSurface(landscape, 'high')!;
      const map = coverMapFor(landscape)!;
      expect(surface.uniforms.uCoverFloor).toBeUndefined();
      expect(surface.declarations.match(/uniform sampler2D/g)).toHaveLength(1);
      expect(surface.fragment.match(/texture2D\(/g)).toHaveLength(1);
      expect(surface.fragment).not.toContain('coverRootContact');
      const coverData = surface.uniforms.uCoverMap.value.image.data as Uint8Array;
      const coverAlpha = new Uint8Array(map.density.length);
      for (let i = 0; i < map.density.length; i++) coverAlpha[i] = coverData[i * 4 + 3];
      expect(coverAlpha).toEqual(map.density);
    }
    const chukar = new LandscapeModel(getArea('chukar-ridge'), 'south-gate');
    expect(groundKitRootContact(chukar)).toBeUndefined();
    expect(groundKitSurface(chukar, 'high')).toBeUndefined();
  });

  it('reuses the cached surface and disposes floor textures cleanly on a quality switch', () => {
    const landscape = new LandscapeModel(QUAIL, 'south-gate');
    const high = groundKitSurface(landscape, 'high')!;
    expect(groundKitSurface(landscape, 'high')).toBe(high);
    let disposed = 0;
    high.uniforms.uCoverFloor!.value.addEventListener('dispose', () => disposed++);
    const lite = groundKitSurface(landscape, 'lite')!;
    expect(lite).not.toBe(high);
    expect(disposed).toBe(1);
    expect(lite.uniforms.uCoverFloor!.value.image.data).toBeInstanceOf(Uint8Array);
    expect(groundKitSurface(landscape, 'lite')).toBe(lite);
  });
});
