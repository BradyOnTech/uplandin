import * as THREE from 'three';
import { mulberry32 } from '../../game/math';
import type { LandscapeModel } from '../../game/landscape';
import { chukarGroundAt } from '../../game/chukarHabitat';
import type { Ctx, Quality, Subsystem } from '../engine';
import { paintChukarGround } from '../subsystems/chukarTerrain';
import { VegetationWind } from '../subsystems/vegetationWind';
import { nearGround } from './chunkGround';
import { Cover, coverHash, coverNoise, coverSmooth } from './coverMap';
import { coverCell, coverMapFor } from './coverRecipes';
import { groundKitColors } from './groundKit';
import { sharptailTuftGeometry } from './sharptailKit';
import { InstanceSink, KitLayer, kitVegetationMaterial, type KitBand } from './kitLayer';
import { floorClear } from './nearFloor';

/**
 * The fine turf round the boots: short, thin, cured blades growing out of the
 * earth between the bunches, on every core ground. Never higher than a
 * shin, so it hides no bird, dog or fallen quail that the bare ground showed.
 */
export interface TurfStyle {
  /** Share of sites grown in the thick of a patch, and between patches. */
  thick: number; thin: number;
  height: readonly [number, number];
  /** Two dead-grass colours and one with life left in it (sRGB). */
  straw: number; pale: number; green: number;
  /** How far the blades lean to the ground's own plant colour. */
  own: number;
}
export const TURF_STYLES: Readonly<Record<string, TurfStyle | undefined>> = {
  'quail-fields': { thick: .8, thin: .12, height: [.05, .14], straw: 0xb08a55, pale: 0xcdb485, green: 0x8b7d4c, own: .3 },
  'pheasant-coverts': { thick: .8, thin: .24, height: [.045, .13], straw: 0xb29a62, pale: 0xd0be8d, green: 0x858147, own: .34 },
  'sharptail-prairie': { thick: 1, thin: .62, height: [.06, .16], straw: 0xa9956a, pale: 0xc9ba90, green: 0x84835a, own: .45 },
  'chukar-ridge': { thick: 1, thin: .55, height: [.06, .16], straw: 0xb89a58, pale: 0xd6c288, green: 0x8d8552, own: .42 },
};
export const TURF_TALLEST = .16;

export interface TurfTuning { band: KitBand; step: number; chunk: number; blades: number }
export const NEAR_TURF: Record<Quality, TurfTuning> = {
  high: { band: { in: [0, 0], out: [4, 16] }, step: .21, chunk: 6, blades: 9 },
  lite: { band: { in: [0, 0], out: [4, 11] }, step: .3, chunk: 6, blades: 7 },
};

/** One small clump at unit height and radius: blades that rise, then bend
 * over, dark at the foot where they shade each other. */
export function turfGeometry(blades: number, seed = 0x7a11): THREE.BufferGeometry {
  const rng = mulberry32(seed), position: number[] = [], normal: number[] = [], color: number[] = [];
  const put = (x: number, y: number, z: number, c: number, s: number, tone: number) => {
    position.push(x, y, z);
    // Mostly up, so the sward takes the light the ground does.
    const n = new THREE.Vector3(c * .35, 1, s * .35).normalize();
    normal.push(n.x, n.y, n.z); color.push(tone, tone, tone * (tone < .7 ? .92 : 1));
  };
  for (let i = 0; i < blades; i++) {
    const a = (i + rng() * .9) / blades * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), turn = a + (rng() - .5) * 1.6;
    const wx = -Math.sin(turn), wz = Math.cos(turn), root = rng() * .62, h = .45 + rng() * .55, lean = .18 + rng() * .75, w = .026 + rng() * .022;
    const at = (t: number) => ({ x: c * (root + lean * t * t), y: h * (t - .28 * t * t * lean) * 1.12 - .05 * (1 - t), z: s * (root + lean * t * t) });
    const foot = at(0), knee = at(.55), tip = at(1), light = .86 + rng() * .3;
    const corner = (p: { x: number; y: number; z: number }, side: number, tone: number) => put(p.x + wx * w * side, p.y, p.z + wz * w * side, c, s, tone);
    corner(foot, -1, .46 * light); corner(foot, 1, .46 * light); corner(knee, .8, .92 * light);
    corner(foot, -1, .46 * light); corner(knee, .8, .92 * light); corner(knee, -.8, .92 * light);
    corner(knee, -.8, .92 * light); corner(knee, .8, .92 * light); corner(tip, 0, 1.12 * light);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return geometry;
}

/**
 * Chukar Ridge's standing grass: cheat and bluebunch in shin-high bunches a
 * pace apart, thick on some faces and thin on others. The ridge's own scatter
 * (chukarEnvironment.ts) has a bunch every forty square yards, which reads as
 * bare hillside round the hunter, most of all on a phone.
 */
export const RIDGE_BUNCHES: Record<Quality, Omit<TurfTuning, 'blades'>> = {
  high: { band: { in: [0, 0], out: [25, 37] }, step: .66, chunk: 18 },
  lite: { band: { in: [0, 0], out: [22, 34] }, step: .7, chunk: 18 },
};
const CHEAT = [0xcbbb94, 0xd8caa6, 0xbcab84], BLUEBUNCH = [0xb0a583, 0xc0b592, 0xa09676];

/** One bunch, or nothing: `cover` is how much grass the ground carries here (0..1). */
export function ridgeBunch(ix: number, iy: number, step: number, coverAt: (x: number, y: number) => number): TurfSite | null {
  const x = (ix + .1 + coverHash(ix, iy, 641) * .8) * step, y = (iy + .1 + coverHash(ix, iy, 642) * .8) * step;
  const patchy = coverNoise(x / 9.3 + 4.1, y / 9.3 + 2.7, 643) * .62 + coverNoise(x / 2.7, y / 2.7, 644) * .38;
  const thick = coverSmooth(.36, .6, patchy);
  if (coverHash(ix, iy, 645) > coverAt(x, y) * (.4 + .75 * thick)) return null;
  const big = coverHash(ix, iy, 646) * (.5 + .5 * thick);
  return { x, y, radius: .17 + big * .17, height: .2 + big * .25, yaw: coverHash(ix, iy, 647) * Math.PI * 2,
    tone: .84 + coverHash(ix, iy, 648) * .26, pick: coverHash(ix, iy, 649) };
}

export interface TurfSite { x: number; y: number; radius: number; height: number; yaw: number; tone: number; pick: number }
/** What grows at one lattice cell, or nothing. Property yards in, metres out. */
export function turfSite(style: TurfStyle, ix: number, iy: number, step: number): TurfSite | null {
  const x = (ix + coverHash(ix, iy, 611)) * step, y = (iy + coverHash(ix, iy, 612)) * step;
  const patchy = coverNoise(x / 4.1 + 1.7, y / 4.1 + 5.3, 613) * .6 + coverNoise(x / 1.3, y / 1.3, 614) * .4;
  const thick = coverSmooth(.34, .56, patchy);
  if (coverHash(ix, iy, 615) > style.thin + (style.thick - style.thin) * thick) return null;
  const big = coverHash(ix, iy, 616) * (.55 + .45 * thick);
  return { x, y, radius: .10 + big * .13, height: style.height[0] + big * (style.height[1] - style.height[0]),
    yaw: coverHash(ix, iy, 617) * Math.PI * 2, tone: .82 + coverHash(ix, iy, 618) * .34, pick: coverHash(ix, iy, 619) };
}

export class NearTurfSystem implements Subsystem {
  readonly id = 'near-turf';
  private readonly wind = new VegetationWind();
  private readonly clock = { value: 0 };
  private readonly layers: KitLayer[] = [];
  private readonly owned: { dispose(): void }[] = [];

  constructor(private readonly landscape: LandscapeModel) {}

  init(ctx: Ctx): void {
    const { landscape } = this, { area } = landscape, style = TURF_STYLES[area.id];
    if (!style) return;
    const { band, step, chunk, blades } = NEAR_TURF[ctx.quality];
    this.wind.connect(ctx);
    const geometry = turfGeometry(blades);
    const material = kitVegetationMaterial({ band, wind: this.wind, clock: this.clock, sway: .16, sheen: .12, upNormals: true, jitter: 5 });
    this.owned.push(geometry, material);
    const ground = nearGround(landscape, ctx.quality), map = coverMapFor(landscape), field = groundKitColors(landscape), cell = coverCell();
    const straw = new THREE.Color(style.straw), pale = new THREE.Color(style.pale), green = new THREE.Color(style.green), own = new THREE.Color(), color = new THREE.Color();
    const matrix = new THREE.Matrix4(), at = new THREE.Vector3(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), size = new THREE.Vector3(), world = { x: 0, z: 0 };
    const bounds = area.world;
    const grows = (x: number, y: number, pick: number): boolean => {
      if (x < bounds.x + 1 || y < bounds.y + 1 || x > bounds.x + bounds.w - 1 || y > bounds.y + bounds.h - 1) return false;
      if (map) { map.sample(x, y, cell); if (cell.cls === Cover.water) return false; }
      else {
        const g = chukarGroundAt(x, y);
        // Rock and scree keep a blade here and there in the cracks.
        if (pick < Math.max(g.talus, g.rimrock) * 1.15) return false;
      }
      return floorClear(area, x, y);
    };
    this.layers.push(new KitLayer(landscape, { name: 'Near turf', chunkYards: chunk, range: band.out[1] + 3, geometry, material,
      fill: (x0: number, y0: number, span: number, sink: InstanceSink) => {
        const ix1 = Math.ceil((x0 + span) / step), iy1 = Math.ceil((y0 + span) / step);
        for (let iy = Math.ceil(y0 / step); iy < iy1; iy++) for (let ix = Math.ceil(x0 / step); ix < ix1; ix++) {
          const site = turfSite(style, ix, iy, step);
          if (!site || !grows(site.x, site.y, site.pick)) continue;
          landscape.propertyToWorld(site.x, site.y, world);
          at.set(world.x, ground(site.x, site.y) - .006, world.z);
          matrix.compose(at, turn.setFromAxisAngle(up, site.yaw), size.set(site.radius, site.height, site.radius));
          color.copy(straw).lerp(pale, coverHash(ix, iy, 620));
          if (site.pick > .82) color.lerp(green, .75);
          if (field) field.plantSample(site.x, site.y, own); else paintChukarGround(landscape, site.x, site.y, own);
          sink.push(matrix, color.lerp(own, style.own).multiplyScalar(site.tone));
        }
      } }));
    if (area.id === 'chukar-ridge') this.addRidgeBunches(ctx, ground, grows);
  }

  private addRidgeBunches(ctx: Ctx, ground: (x: number, y: number) => number, grows: (x: number, y: number, pick: number) => boolean): void {
    const { landscape } = this, { band, step, chunk } = RIDGE_BUNCHES[ctx.quality];
    const geometry = sharptailTuftGeometry(ctx.quality), material = kitVegetationMaterial({ band, wind: this.wind, clock: this.clock, sway: .17, sheen: .2, upNormals: true, jitter: 7, through: .35 });
    this.owned.push(geometry, material);
    const matrix = new THREE.Matrix4(), at = new THREE.Vector3(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), size = new THREE.Vector3(),
      world = { x: 0, z: 0 }, color = new THREE.Color(), own = new THREE.Color();
    const coverAt = (x: number, y: number) => {
      const g = chukarGroundAt(x, y);
      return Math.min(1, (g.cheat + g.bunchgrass) * 1.25 * (1 - g.talus) * (1 - g.sage * .35)) * (1 - g.rimrock);
    };
    this.layers.push(new KitLayer(landscape, { name: 'Ridge bunchgrass', chunkYards: chunk, range: band.out[1] + 4, geometry, material,
      fill: (x0: number, y0: number, span: number, sink: InstanceSink) => {
        const ix1 = Math.ceil((x0 + span) / step), iy1 = Math.ceil((y0 + span) / step);
        for (let iy = Math.ceil(y0 / step); iy < iy1; iy++) for (let ix = Math.ceil(x0 / step); ix < ix1; ix++) {
          const site = ridgeBunch(ix, iy, step, coverAt);
          if (!site || !grows(site.x, site.y, site.pick)) continue;
          const g = chukarGroundAt(site.x, site.y), tones = g.bunchgrass > g.cheat ? BLUEBUNCH : CHEAT, low = g.bunchgrass > g.cheat ? 1 : .8;
          landscape.propertyToWorld(site.x, site.y, world);
          at.set(world.x, ground(site.x, site.y) - .02, world.z);
          matrix.compose(at, turn.setFromAxisAngle(up, site.yaw), size.set(site.radius, site.height * low, site.radius));
          color.setHex(tones[Math.floor(site.pick * tones.length)]);
          paintChukarGround(landscape, site.x, site.y, own);
          sink.push(matrix, color.lerp(own, .34).multiplyScalar(site.tone));
        }
      } }));
  }

  update(ctx: Ctx): void {
    if (!this.layers.length) return;
    this.clock.value = ctx.time; this.wind.update();
    for (const layer of this.layers) layer.update(ctx);
  }

  stats() { return this.layers[0]?.stats(); }

  dispose(ctx: Ctx): void {
    for (const layer of this.layers) layer.dispose(ctx);
    for (const item of this.owned) item.dispose();
    this.layers.length = 0; this.owned.length = 0;
  }
}
