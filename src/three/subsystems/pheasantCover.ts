import * as THREE from 'three';
import { shareCorners } from '../sharedCorners';
import { lightAtCorners } from '../cornerLight';
import { OCCLUSION_WEIGHT, writeOcclusionWeight } from '../foliageMask';
import { lightThroughLeaves } from '../foliageLight';
import { PHEASANT_MATERIALS } from '../palette';
import type { GroundSample, LandscapeModel } from '../../game/landscape';
import { PROPERTY_PX_TO_M } from '../../game/landscape';
import { mulberry32 } from '../../game/math';
import type { Ctx, Subsystem } from '../engine';
import type { Hunt3DSystem } from './hunt3d';

import { pheasantCoverAt, pheasantCoverFringeAt, pheasantFields, samplePheasantHarvest, pheasantPlantClear, pheasantPonds } from './pheasantLandscape';
import { viewCamera } from '../viewCamera';

function cellSeed(x: number, z: number, seed: number): number {
  let h = seed ^ Math.imul(x, 374761393) ^ Math.imul(z, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function standVigor(x: number, y: number): number {
  return THREE.MathUtils.smoothstep(Math.sin(x * .071 + Math.sin(y * .047) * 2.1)
    * Math.cos(y * .063 + Math.sin(x * .029)), -.55, .55);
}

function habitatGeometry(kind: 'prairie' | 'cattail' | 'stubble' | 'litter', lite: boolean, distant = false, medium = false): THREE.BufferGeometry {
  const rng = mulberry32(kind === 'prairie' ? 0x51a7 : kind === 'cattail' ? 0xca77 : 0x57bb1e);
  const positions: number[] = [];
  const colors: number[] = [];
  const roots: number[] = [];
  let rootX = 0, rootZ = 0;
  const push = (vertices: number[], color: THREE.Color): void => {
    positions.push(...vertices);
    for (let i = 0; i < vertices.length; i += 3) {
      // A restrained root-to-tip gradient gives overlapping blades depth
      // without textures, alpha overdraw or another rendering pass.
      const light = kind === 'prairie' || kind === 'cattail'
        ? .68 + Math.min(1, vertices[i + 1] / (kind === 'cattail' ? 1.7 : .9)) * .45 : 1;
      colors.push(color.r * light, color.g * light, color.b * light);
      roots.push(rootX, 0, rootZ);
    }
  };
  // Instance tinting multiplies these vertex colors, so keep the blades light.
  // The variation belongs in the instance palette, not in nearly-black stems.
  const straw = new THREE.Color(0xfff0c2);
  const olive = new THREE.Color(0xcdd09f);
  const reed = new THREE.Color(0xe8d7a2);
  const head = new THREE.Color(0x7a5231);

  if (kind === 'litter') {
    // Fallen stems form small, broken mats, rather than upright miniature
    // grass. Broad enough to read at walking height, with no alpha texture.
    for (let i = 0; i < 10; i++) {
      const angle = rng() * Math.PI * 2, length = .18 + rng() * .50;
      const x = (rng() - .5) * 1.8, z = (rng() - .5) * 1.8;
      const dx = Math.cos(angle), dz = Math.sin(angle), width = .015 + rng() * .025;
      const y = .035 + rng() * .018;
      push([
        x - dz * width, y, z + dx * width,
        x + dz * width, y, z - dx * width,
        x + dx * length + dz * width * .25, y + .01, z + dz * length - dx * width * .25,
        x - dz * width, y, z + dx * width,
        x + dx * length + dz * width * .25, y + .01, z + dz * length - dx * width * .25,
        x + dx * length - dz * width * .25, y + .01, z + dz * length + dx * width * .25,
      ], straw.clone().lerp(olive, rng() * .45).multiplyScalar(.68 + rng() * .18));
    }
  }

  const count = kind === 'litter' ? 0 : kind === 'prairie' ? (distant ? 4 : medium ? 7 : lite ? 10 : 18) : kind === 'cattail' ? (distant ? 3 : medium ? 4 : lite ? 5 : 8) : (lite ? 7 : 12);
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.42;
    const sx = Math.sin(angle);
    const sz = Math.cos(angle);
    const px = Math.cos(angle);
    const pz = -Math.sin(angle);
    const root = rng() * (kind === 'stubble' ? 0.67 : kind === 'cattail' ? 0.55 : 0.66);
    const x = sx * root;
    const z = sz * root;
    rootX = x; rootZ = z;
    // Lite uses a lower pixel budget. Fewer broader blades preserve a
    // tuft's body better than thin geometry that alternates between pixels.
    const width = (kind === 'cattail' ? 0.018 : kind === 'prairie' ? 0.045 + rng() * 0.040 : 0.014 + rng() * 0.018) * (distant ? 3 : medium ? 2 : lite ? 1.3 : 1);
    const height = kind === 'prairie'
      ? 0.46 + rng() * 0.65
      : kind === 'cattail'
        ? 1.55 + rng() * 0.64
        : 0.11 + rng() * 0.22;
    const lean = kind === 'stubble' ? 0.015 : 0.12 + rng() * (kind === 'cattail' ? 0.24 : 0.58);
    const curve = (rng() - 0.5) * (kind === 'cattail' ? 0.08 : 0.28);
    const tone = kind === 'cattail'
      ? reed.clone().lerp(straw, rng() * 0.22)
      : straw.clone().lerp(olive, rng() * (kind === 'stubble' ? 0.2 : 0.42));
    const midX = x + sx * lean * 0.34 + px * curve * 0.35;
    const midZ = z + sz * lean * 0.34 + pz * curve * 0.35;
    const tipX = x + sx * lean + px * curve;
    const tipZ = z + sz * lean + pz * curve;
    const midY = height * 0.54;
    const nearPrairie = kind === 'prairie' && !distant && !medium;
    const rootWidth = kind === 'prairie' ? width * (nearPrairie ? .16 : .38) : width;
    if (kind === 'prairie' && !distant) {
      // Standing grass carries its seed on a culm above arching leaves.
      // Separate that fine upper structure from the broad lower foliage.
      // These points consume no new RNG, preserving the authored roots.
      const stalkWidth = medium ? .012 : .007;
      const stalkTipWidth = stalkWidth * (medium ? 1 : .22);
      push([
        x-px*stalkWidth,0,z-pz*stalkWidth, x+px*stalkWidth,0,z+pz*stalkWidth,
        tipX+px*stalkTipWidth,height,tipZ+pz*stalkTipWidth,
        x-px*stalkWidth,0,z-pz*stalkWidth, tipX+px*stalkTipWidth,height,tipZ+pz*stalkTipWidth,
        tipX-px*stalkTipWidth,height,tipZ-pz*stalkTipWidth,
      ],tone);
      const shoulderX=x+sx*lean*.42+px*curve*.2;
      const shoulderZ=z+sz*lean*.42+pz*curve*.2;
      // Standing autumn leaves arch away from the culm and hang below
      // their shoulder. Vary the droop without changing roots or stem height.
      const shoulderY=height*.46;
      const reach=1.45+(i%4)*.17;
      const endX=x+sx*lean*reach+px*curve;
      const endZ=z+sz*lean*reach+pz*curve;
      const endY=height*(.27+(i%4)*.07);
      const bendX=x+sx*lean*1.02+px*curve*.65;
      const bendZ=z+sz*lean*1.02+pz*curve*.65;
      const bendY=height*(.66+(i%3)*.035);
      // Close leaves need a slender, tapering silhouette. Keep the wider
      // distant representation where thin leaves would disappear between pixels.
      const w=width*(medium ? .43 : .45);
      if (medium) {
        push([
          x-px*rootWidth,0,z-pz*rootWidth, x+px*rootWidth,0,z+pz*rootWidth,
          shoulderX+px*w,shoulderY,shoulderZ+pz*w,
          x-px*rootWidth,0,z-pz*rootWidth, shoulderX+px*w,shoulderY,shoulderZ+pz*w,
          shoulderX-px*w,shoulderY,shoulderZ-pz*w,
          shoulderX-px*w,shoulderY,shoulderZ-pz*w, shoulderX+px*w,shoulderY,shoulderZ+pz*w,
          bendX+px*w*.45,bendY,bendZ+pz*w*.45,
          shoulderX-px*w,shoulderY,shoulderZ-pz*w, bendX+px*w*.45,bendY,bendZ+pz*w*.45,
          bendX-px*w*.45,bendY,bendZ-pz*w*.45,
          bendX-px*w*.45,bendY,bendZ-pz*w*.45, bendX+px*w*.45,bendY,bendZ+pz*w*.45,
          endX,endY,endZ,
        ],tone);
      } else {
      // A shallow center fold gives the two faces different normals as
      // light crosses the leaf, without adding another material pass.
      const fold = w * .4;
      const row = (cx:number,cy:number,cz:number,halfWidth:number,ridge:number) => ({
        left: [cx-px*halfWidth,cy,cz-pz*halfWidth],
        center: [cx+sx*ridge,cy,cz+sz*ridge],
        right: [cx+px*halfWidth,cy,cz+pz*halfWidth],
      });
      const rows = [row(x,0,z,rootWidth,0),
        row(shoulderX,shoulderY,shoulderZ,w,fold),
        row(bendX,bendY,bendZ,w*.30,fold*.30)];
      for (let segment=0;segment<2;segment++) {
        const a=rows[segment],b=rows[segment+1];
        push([
          ...a.left,...a.center,...b.center, ...a.left,...b.center,...b.left,
          ...a.center,...a.right,...b.right, ...a.center,...b.right,...b.center,
        ],tone);
      }
      const end=rows[2];
      push([...end.left,...end.center,endX,endY,endZ,
        ...end.center,...end.right,endX,endY,endZ],tone);
      }
    } else {
      // Three tapered facets give the blade a visible lower body and a bent
      // silhouette. One root-to-tip triangle reduced prairie to toothpicks.
      push([
        x - px * rootWidth, 0, z - pz * rootWidth,
        x + px * rootWidth, 0, z + pz * rootWidth,
        midX + px * width * 0.82, midY, midZ + pz * width * 0.82,
        x - px * rootWidth, 0, z - pz * rootWidth,
        midX + px * width * 0.82, midY, midZ + pz * width * 0.82,
        midX - px * width * 0.82, midY, midZ - pz * width * 0.82,
        midX - px * width * 0.82, midY, midZ - pz * width * 0.82,
        midX + px * width * 0.82, midY, midZ + pz * width * 0.82,
        tipX, height, tipZ,
      ], tone);
    }

    if (kind === 'cattail') {
      // The seed stalk is thin; broad leaves supply most of the plant's
      // silhouette. Keep them rooted and bending outward below the head.
      for (const side of [-1, 1]) {
        const leafHeight = height * (.58 + rng() * .18);
        const reach = .32 + rng() * .22;
        const lw = (.045 + rng() * .025) * (lite ? 1.35 : 1);
        const mx = x + sx * reach * side * .35, mz = z + sz * reach * side * .35;
        const tx = x + sx * reach * side, tz = z + sz * reach * side;
        push([
          x, .02, z, mx - px * lw, leafHeight * .65, mz - pz * lw,
          mx + px * lw, leafHeight * .65, mz + pz * lw,
          mx - px * lw, leafHeight * .65, mz - pz * lw,
          tx, leafHeight, tz, mx + px * lw, leafHeight * .65, mz + pz * lw,
        ], tone);
      }
    }

    const seeded = kind === 'cattail' || (kind === 'prairie' && i % 5 === 0);
    if (!seeded) continue;
    if (kind === 'prairie') {
      const seedTone=tone.clone().multiplyScalar(.85);
      if (!distant) {
        // An open seed panicle rather than a solid spear at eye level.
        for (let branch=0;branch<3;branch++) for (const side of [-1,1]) {
          const t=.86+branch*.065;
          const cx=x+(tipX-x)*t,cz=z+(tipZ-z)*t;
          const reach=(.055-branch*.013)*side;
          const y=height*t;
          push([
            cx,y,cz,
            cx+px*reach,height*(t+.07),cz+pz*reach,
            cx+px*reach*.88,height*(t+.062),cz+pz*reach*.88,
          ],seedTone);
        }
      } else {
        const hw=.037,hh=.13;
        push([
          tipX,height-hh*.7,tipZ, tipX+px*hw,height-hh*.2,tipZ+pz*hw,
          tipX,height+hh*.35,tipZ,
          tipX,height-hh*.7,tipZ, tipX,height+hh*.35,tipZ,
          tipX-px*hw,height-hh*.2,tipZ-pz*hw,
        ],seedTone);
      }
      continue;
    }
    // Solid slender seed heads retain volume as the player walks past.
    // Only nearby tiers need radial faces; distant heads keep a cheap card.
    const hw = 0.023;
    const hh = 0.18 * (.92 + (i % 3) * .08);
    const cy = height - hh * .35;
    if (!distant && !medium) {
      const sides = 6;
      const slopeX = (tipX - midX) / (height - midY);
      const slopeZ = (tipZ - midZ) / (height - midY);
      const center = (y: number): number[] => [tipX + (y - height) * slopeX, y, tipZ + (y - height) * slopeZ];
      const ring = (a: number, y: number): number[] => {
        const c = center(y);
        return [c[0] + Math.cos(a) * hw, y, c[2] + Math.sin(a) * hw];
      };
      const bottom = center(cy - hh * .5), top = center(cy + hh * .5);
      for (let face = 0; face < sides; face++) {
        const a = face * Math.PI * 2 / sides, b = (face + 1) * Math.PI * 2 / sides;
        const loA = ring(a, cy - hh * .36), loB = ring(b, cy - hh * .36);
        const hiA = ring(a, cy + hh * .36), hiB = ring(b, cy + hh * .36);
        push([...loA, ...hiA, ...hiB, ...loA, ...hiB, ...loB,
          ...bottom, ...loA, ...loB, ...top, ...hiB, ...hiA], head);
      }
    } else if (medium) {
      // Crossed tapered silhouettes are enough once individual facets are small.
      for (const angle of [0, Math.PI / 2]) {
        const vx = Math.cos(angle) * hw, vz = Math.sin(angle) * hw;
        const outline = [
          [tipX, cy - hh * .5, tipZ],
          [tipX - vx, cy - hh * .36, tipZ - vz],
          [tipX - vx, cy + hh * .36, tipZ - vz],
          [tipX, cy + hh * .5, tipZ],
          [tipX + vx, cy + hh * .36, tipZ + vz],
          [tipX + vx, cy - hh * .36, tipZ + vz],
        ];
        for (let j = 1; j < outline.length - 1; j++) push([...outline[0], ...outline[j], ...outline[j + 1]], head);
      }
    } else {
      push([
        tipX - px * hw, cy - hh * .35, tipZ - pz * hw,
        tipX + px * hw, cy - hh * .35, tipZ + pz * hw,
        tipX, cy + hh * .5, tipZ,
        tipX - px * hw, cy - hh * .35, tipZ - pz * hw,
        tipX, cy - hh * .5, tipZ,
        tipX + px * hw, cy - hh * .35, tipZ + pz * hw,
      ], head);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('bladeRoot', new THREE.Float32BufferAttribute(roots, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.userData = { kind: `pheasant-${kind}`, triangles: positions.length / 9 };
  return geometry;
}

/** The blades carry straw in their own colour as well; this keeps the two
 * together from doubling into orange. */
const CURED = new THREE.Color(0xd8d4c4);

/** Stems round a hunter wading a stand: full lean inside `near`, none past
 * `far` (m from his eye); only stem parts above `from`..`to` (m) lean, up to
 * `max` radians away from him. */
export const HUNTER_LEAN = { near: 2.2, far: 3.6, from: .75, to: 1.35, max: .7 } as const;

/** How far (radians) a stem part this high (m) leans at this distance (m). */
export function hunterLean(height: number, distance: number): number {
  const { near, far, from, to, max } = HUNTER_LEAN;
  return (1 - THREE.MathUtils.smoothstep(distance, near, far)) * THREE.MathUtils.smoothstep(height, from, to) * max;
}

const glsl = (value: number) => value.toFixed(3);

/** Full-property grain stubble, protective grass and dense rooted wet margins. */
export class PheasantCoverSystem implements Subsystem {
  readonly id = 'grass';
  private objects: THREE.InstancedMesh[] = [];
  private batches: { mesh: THREE.InstancedMesh; bounds: THREE.Box3; range: number; near?: THREE.BufferGeometry; middle?: THREE.BufferGeometry; far?: THREE.BufferGeometry; detailRange: number; middleRange: number }[] = [];
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private pushed!: THREE.Material;
  private standing!: THREE.Material;
  private surface: GroundSample = { height: 0, slope: 0, gradeX: 0, gradeZ: 0, rockiness: 0, vegetation: 0, moisture: 0 };
  private world = { x: 0, z: 0 };
  private wind = { value: 0 };
  private hunt!: Hunt3DSystem;
  private dogBodies = { value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)] };
  private hunterPosition = { value: new THREE.Vector2() };
  private abort = new AbortController();
  private disturbanceCursor = 0;
  private disturbances = { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, -100, 0)) };
  /** A dog pushing through standing cover: where, when and how hard. */
  private wake = { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -100, 0)) };
  private wakeCursor = 0;
  private wakeFrom = [{ x: NaN, z: NaN, time: 0 }, { x: NaN, z: NaN, time: 0 }];
  /** How far each dog's body presses the stems aside: wider once it stands on point. */
  private dogReach = { value: [.85, .85] };
  private property = { x: 0, y: 0 };
  private lastTime = 0;
  private windDirection = { value: new THREE.Vector2(1, 0) };
  private windStrength = { value: 1 };
  /** Displayed wind angle; eased toward the live hunt front each update. */
  private windAngle = 0;
  constructor(private readonly landscape: LandscapeModel) {}

  /** Approximate crown height above the local soil for released stems.
   * Samples the same stands as placement; no hidden animal information. */
  launchHeightAt(x: number, z: number): number {
    const property = this.landscape.worldToProperty(x, z, { x: 0, y: 0 });
    if (!pheasantPlantClear(this.landscape.area, property.x, property.y)) return .15;
    const surface = this.landscape.surfaceAtWorld(x, z, this.surface);
    for (const pond of pheasantPonds(this.landscape)) {
      const radius = Math.hypot((property.x - pond.x) * PROPERTY_PX_TO_M / pond.rx,
        (property.y - pond.y) * PROPERTY_PX_TO_M / pond.ry);
      const depth = pond.waterY - surface.height;
      if (radius < 1.48 && depth > -1.4 && depth < .95 && surface.moisture > .10) return 2.25;
    }
    if (pheasantCoverAt(this.landscape.area, property.x, property.y)) return (1.45 + standVigor(property.x, property.y) * .35) * 1.1;
    return .3 + pheasantCoverFringeAt(this.landscape.area, property.x, property.y) * 1.1;
  }

  init(ctx: Ctx): void {
    const lite = ctx.quality === 'lite', area = this.landscape.area;
    ctx.events.addEventListener('bird-cover-disturbance', ((event: CustomEvent<{ x: number; z: number }>) => {
      const { x, z } = event.detail;
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      this.disturbances.value[this.disturbanceCursor].set(x, z, ctx.time, 2.6);
      this.disturbanceCursor = (this.disturbanceCursor + 1) % this.disturbances.value.length;
    }) as EventListener, { signal: this.abort.signal });
    this.hunt = ctx.get<Hunt3DSystem>('hunt3d');
    const hunt = this.hunt.huntState();
    // Seed from the launch wind; update() follows the live hunt state as a
    // passing front turns or eases the field (never an init-time cache).
    this.windAngle = hunt.wind;
    this.windDirection.value.set(Math.cos(this.windAngle), Math.sin(this.windAngle));
    this.windStrength.value = hunt.windStrength === 'calm' ? .35 : hunt.windStrength === 'strong' ? 1.7 : 1;
    const geometries = { prairie: habitatGeometry('prairie', lite), cattail: habitatGeometry('cattail', lite), stubble: habitatGeometry('stubble', lite), litter: habitatGeometry('litter', lite) };
    const distant = { prairie: habitatGeometry('prairie', true, true), cattail: habitatGeometry('cattail', true, true) };
    const middle = { prairie: habitatGeometry('prairie', lite, false, true), cattail: habitatGeometry('cattail', lite, false, true) };
    this.geometries.push(...Object.values(geometries), ...Object.values(middle), ...Object.values(distant));
    if (lite) this.geometries.forEach(shareCorners);
    // Standing cover is a million corners on a phone. Only plants near the
    // hunter or a dog are ever pushed aside; the rest just stand in the wind.
    const coverMaterial = (pushed: boolean) => {
    const material = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x8d8061, emissiveIntensity: .085, vertexColors: true, side: THREE.DoubleSide });
    if (pushed) material.defines = { COVER_PUSHED: '' };
    material.onBeforeCompile = shader => {
      writeOcclusionWeight(shader, OCCLUSION_WEIGHT.cover);
      // A whole field of glowing blades burns orange; cured grass is half opaque.
      lightThroughLeaves(shader, .42);
      lightAtCorners(shader, { plant: true });
      shader.uniforms.uPheasantWind = this.wind;
      shader.uniforms.uCoverDisturbance = this.disturbances;
      shader.uniforms.uCoverHunter = this.hunterPosition;
      shader.uniforms.uCoverDogs = this.dogBodies;
      shader.uniforms.uCoverDogReach = this.dogReach;
      shader.uniforms.uCoverWake = this.wake;
      shader.uniforms.uPheasantWindDirection = this.windDirection;
      shader.uniforms.uPheasantWindStrength = this.windStrength;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uPheasantWind;\nuniform vec2 uPheasantWindDirection;\nuniform float uPheasantWindStrength;\nuniform vec4 uCoverDisturbance[4];\nuniform vec2 uCoverHunter;\nuniform vec4 uCoverDogs[2];\nuniform float uCoverDogReach[2];\nuniform vec4 uCoverWake[8];\nattribute vec3 bladeRoot;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
          float phase = instanceMatrix[3].x * .15 + instanceMatrix[3].z * .11;
          vec2 localWind = vec2(dot(normalize(instanceMatrix[0].xz), uPheasantWindDirection),
            dot(normalize(instanceMatrix[2].xz), uPheasantWindDirection));
          float gust = .045 + sin(uPheasantWind * 1.35 + phase) * .024
            + sin(uPheasantWind * .60 + phase * .32) * .016;
          transformed.xz += localWind * gust * uPheasantWindStrength * position.y * position.y;
          #ifdef COVER_PUSHED
          // Vegetation touching the hunter bends aside. Roots stay planted;
          // no fade, shrinking or corridor toward the target.
          vec2 bodyAway = (instanceMatrix * vec4(bladeRoot, 1.0)).xz - uCoverHunter;
          float bodyDistance = length(bodyAway);
          float bodyPart = 1.0 - smoothstep(.35, 1.4, bodyDistance);
          vec2 bodyDirection = bodyAway / max(bodyDistance, .10);
          vec2 bodyLocal = vec2(dot(normalize(instanceMatrix[0].xz), bodyDirection),
            dot(normalize(instanceMatrix[2].xz), bodyDirection));
          // Wading a stand presses the tall stems round the hunter back and
          // out above the leaf mass, so stalks right at his eye do not cut
          // the sky a bird gets up into, or cross the gun he carries. Only
          // the stems' upper parts lean; the cover below stays as it grows.
          float stemHeight = position.y * length(instanceMatrix[1].xyz);
          float lean = (1.0 - smoothstep(${glsl(HUNTER_LEAN.near)}, ${glsl(HUNTER_LEAN.far)}, bodyDistance))
            * smoothstep(${glsl(HUNTER_LEAN.from)}, ${glsl(HUNTER_LEAN.to)}, stemHeight) * ${glsl(HUNTER_LEAN.max)};
          float hunterPress = max(bodyPart, lean / ${glsl(HUNTER_LEAN.max)});
          float bodyBend = max(bodyPart * 1.2, lean);
          transformed.xz += bodyLocal * position.y * sin(bodyBend);
          transformed.y -= position.y * (1.0 - cos(bodyBend));
          // Capsule contact follows the visible dog body, never its scent target.
          // Roots remain fixed and surrounding habitat stays fully opaque.
          vec2 rootWorld = (instanceMatrix * vec4(bladeRoot, 1.0)).xz;
          float dogContact = 0.0;
          vec2 dogDirection = vec2(0.0);
          for (int dogIndex = 0; dogIndex < 2; dogIndex++) {
            vec4 dog = uCoverDogs[dogIndex];
            if (dot(dog.zw, dog.zw) < .5) continue;
            vec2 relative = rootWorld - dog.xy;
            vec2 away = relative - dog.zw * clamp(dot(relative, dog.zw), -.45, .45);
            float contact = 1.0 - smoothstep(.18, uCoverDogReach[dogIndex], length(away));
            if (contact > dogContact) {
              dogContact = contact;
              dogDirection = away / max(length(away), .08);
            }
          }
          vec2 dogLocal = vec2(dot(normalize(instanceMatrix[0].xz), dogDirection),
            dot(normalize(instanceMatrix[2].xz), dogDirection));
          // Overlapping bodies must not add bends and fold stems below ground.
          float dogBend = dogContact * .95 * (1.0 - hunterPress);
          transformed.xz += dogLocal * position.y * sin(dogBend);
          transformed.y -= position.y * (1.0 - cos(dogBend));
          // The dog's wake: stems it shoved aside rock back upright behind
          // it, so the tops show where it is working from far across a field.
          for (int i = 0; i < 8; i++) {
            vec4 wake = uCoverWake[i];
            float age = uPheasantWind - wake.z;
            if (age < 0.0 || age >= 2.6) continue;
            vec2 away = rootWorld - wake.xy;
            float reach = length(away);
            float influence = (1.0 - smoothstep(.2, 1.3, reach)) * wake.w;
            if (influence <= 0.0) continue;
            float rock = sin(age * 6.5 + .5) * exp(-age * 1.8);
            vec2 direction = away / max(reach, .15);
            vec2 localDirection = vec2(dot(normalize(instanceMatrix[0].xz), direction),
              dot(normalize(instanceMatrix[2].xz), direction));
            transformed.xz += localDirection * influence * rock * .32 * position.y * position.y * (1.0 - hunterPress);
          }
          for (int i = 0; i < 4; i++) {
            vec4 disturbance = uCoverDisturbance[i];
            float age = uPheasantWind - disturbance.z;
            if (age < 0.0 || age >= 2.5) continue;
            vec2 away = instanceMatrix[3].xz - disturbance.xy;
            float radius = max(disturbance.w, .001);
            float influence = 1.0 - smoothstep(0.0, radius, length(away));
            float kick = sin(age * 9.0) * exp(-age * 2.8);
            vec2 direction = away / max(length(away), .15);
            vec2 localDirection = vec2(dot(normalize(instanceMatrix[0].xz), direction),
              dot(normalize(instanceMatrix[2].xz), direction));
            transformed.xz += localDirection * influence * kick * .40 * position.y * position.y;
          }
          #endif
          #endif`);
    };
    material.customProgramCacheKey = () => `pheasant-rooted-cover-wind-v9-${pushed ? 'pushed' : 'still'}`; this.materials.push(material);
    return material;
    };
    const material = this.pushed = coverMaterial(true); this.standing = coverMaterial(false);
    // Keep the same habitat footprint in both tiers. Distance changes blade
    // complexity, not the height or presence of protective cover.
    const fields = pheasantFields(area), ponds = pheasantPonds(this.landscape);
    const harvestSample = { amount: 0, row: 0, angle: 0 };
    const fringeHarvestSample = { amount: 0, row: 0, angle: 0 };
    const TILE = 168, spacing = 2.8;
    const straw = new THREE.Color(PHEASANT_MATERIALS.straw), amber = new THREE.Color(PHEASANT_MATERIALS.amber), olive = new THREE.Color(PHEASANT_MATERIALS.olive), reed = new THREE.Color(PHEASANT_MATERIALS.reed), color = new THREE.Color();
    type Plant = { x: number; y: number; scale: number; angle: number; color: number; low?: boolean; spread?: number; height?: number };
    for (let ty = area.world.y; ty < area.world.y + area.world.h; ty += TILE) for (let tx = area.world.x; tx < area.world.x + area.world.w; tx += TILE) {
      const groups: Record<keyof typeof geometries, Plant[]> = { prairie: [], cattail: [], stubble: [], litter: [] };
      for (let row = 0; row < Math.ceil(TILE / spacing); row++) for (let column = 0; column < Math.ceil(TILE / spacing); column++) {
        const cellX = tx + column * spacing, cellY = ty + row * spacing, rng = mulberry32(cellSeed(Math.round(cellX * 10), Math.round(cellY * 10), area.terrain.seed));
        const x = cellX + rng() * Math.min(spacing, tx + TILE - cellX), y = cellY + rng() * Math.min(spacing, ty + TILE - cellY);
        if (!pheasantPlantClear(area, x, y)) continue;
        this.landscape.surfaceAtProperty(x, y, this.surface);
        const { moisture, vegetation, height } = this.surface, cover = pheasantCoverAt(area, x, y);
        samplePheasantHarvest(area, x, y, fields, harvestSample);
        const harvest = harvestSample.amount, keep = rng();
        const pond = ponds.find(p => Math.hypot((x - p.x) * PROPERTY_PX_TO_M / p.rx, (y - p.y) * PROPERTY_PX_TO_M / p.ry) < 1.48);
        const depth = pond ? pond.waterY - height : -10;
        // Rhizomes belong in mud, not on top of the water plane. Very deep
        // open water remains open; the head and blades emerge on the margin.
        if (pond && depth > -1.4 && depth < .95 && moisture > .10 && rng() < .68 + moisture * .25) {
          for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
            const cx = cellX + (dx + .15 + rng() * .7) * spacing / 3;
            const cy = cellY + (dy + .15 + rng() * .7) * spacing / 3;
            const reedDepth = pond.waterY - this.landscape.heightAtProperty(cx, cy);
            if (!pheasantPlantClear(area, cx, cy) || reedDepth < -1.4 || reedDepth > .95) continue;
            groups.cattail.push({ x: cx, y: cy, scale: .95 + rng() * .25,
              angle: rng() * Math.PI * 2, color: color.copy(reed).lerp(amber, rng() * .25).getHex() });
          }
          continue;
        }
        if (pond && depth > .12) continue;
        // Separate seed avoids shifting the established standing vegetation.
        // Keep mats patchy and on dry ground; they share the cover material.
        const litterRng = mulberry32(cellSeed(Math.round(x * 10), Math.round(y * 10), area.terrain.seed ^ 0x1177e));
        // Harvested fields carry their own crop residue (PheasantCropResidue).
        if (moisture < .48 && harvest <= .3 && litterRng() < (cover ? .28 : .55)) {
          groups.litter.push({ x, y, scale: .9 + litterRng() * .8,
            angle: harvest > .3 ? harvestSample.angle : litterRng() * Math.PI * 2,
            color: color.copy(straw).lerp(olive, moisture * .45).getHex() });
        }
        if (cover || pheasantCoverFringeAt(area, x, y) > .02) {
          // Overlapping rooted clumps make a stand, rather than a scatter of
          // ornamental tufts. Preserve the same density on the lite tier.
          for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
            const cx = cellX + (dx + .15 + rng() * .7) * spacing / 3;
            const cy = cellY + (dy + .15 + rng() * .7) * spacing / 3;
            if (!pheasantPlantClear(area, cx, cy)) continue;
            const core = pheasantCoverAt(area, cx, cy);
            const fringe = core ? 1 : pheasantCoverFringeAt(area, cx, cy);
            // A separate seed keeps core plant placement independent of fringe sampling.
            const fringeRng = mulberry32(cellSeed(Math.round(cx * 100), Math.round(cy * 100), area.terrain.seed ^ 0xf219));
            if (!core) {
              // The ground painter blends cut fields continuously. Do the same
              // at each fringe root instead of cutting off an entire grid cell.
              samplePheasantHarvest(area, cx, cy, fields, fringeHarvestSample);
              this.landscape.surfaceAtProperty(cx, cy, this.surface);
              const cut = fringeHarvestSample.amount * (1 - THREE.MathUtils.smoothstep(this.surface.moisture, .25, .36));
              if (fringeRng() > fringe * .85 * (1 - cut)) continue;
            }
            if (pond && pond.waterY - this.landscape.heightAtProperty(cx, cy) > .12) continue;
            // Stand-scale variation is shared by neighboring roots. Independent
            // per-plant randomness alone makes a field read as one uniform hedge.
            // Warped bands create broad upright stands and spreading, weathered
            // bunches, retaining every root and substantial core height.
            const stand = standVigor(cx, cy);
            const weathered = THREE.MathUtils.smoothstep(
              Math.sin(cx * .12 + cy * .057 + Math.sin(cy * .11)), .15, .85) * (1 - stand);
            const coreHeight = 1.45 + stand * .35;
            groups.prairie.push({ x: cx, y: cy, scale: .94 + rng() * .22,
              height: core ? coreHeight : .50 + fringe * .75,
              spread: 1.16 + weathered * .28, angle: rng() * Math.PI * 2,
              // Broad cool vigorous stands and buff weathered stretches read
              // as plant communities; small independent tint noise must not
              // flatten their shared color back into one straw-colored hedge.
              color: color.copy(straw).lerp(olive, Math.min(.5, moisture * .35 + stand * .42))
                .lerp(amber, rng() * .06 + weathered * .32).lerp(CURED, .4).getHex() });
          }
          continue;
        }
        if (harvest > .3 && moisture < .36) continue;
        // Brome and foxtail verges along fences, headlands and field roads:
        // knee-high, clumped and continuous enough to outline every field.
        // A separate stream leaves the established placement untouched.
        const vergeRng = mulberry32(cellSeed(Math.round(x * 10), Math.round(y * 10), area.terrain.seed ^ 0x7e26e));
        if (moisture < .5 && !pond) {
          const vergeAmount = 1 - harvest / .3;
          for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
            if (vergeRng() > .78 * vergeAmount) continue;
            const vx = cellX + (dx + .1 + vergeRng() * .8) * spacing / 3;
            const vy = cellY + (dy + .1 + vergeRng() * .8) * spacing / 3;
            if (!pheasantPlantClear(area, vx, vy)) continue;
            const seed = vergeRng();
            if (lite && seed < .3) continue;
            // Tallest in the middle of the strip, where the mower never reaches.
            groups.prairie.push({ x: vx, y: vy, scale: .74 + vergeRng() * .3, height: .38 + seed * .3 + vergeAmount * .22,
              spread: 1.05 + vergeRng() * .25, angle: vergeRng() * Math.PI * 2,
              color: color.copy(straw).lerp(olive, .22 + vergeRng() * .3).lerp(amber, vergeRng() * .18).getHex() });
          }
        }
        const drift = .50 + Math.sin(x * .065 + Math.sin(y * .038) * 2.4) * .27 + Math.cos(y * .07) * .20;
        // Low, weathered grass fills the spaces between standing bunches.
        // Reuse the prairie mesh so the extra ground layer needs no new draw.
        if (!cover && keep < (lite ? .18 : .28) && drift < .64) {
          groups.prairie.push({ x, y, scale: .65 + rng() * .5, low: true,
            angle: rng() * Math.PI * 2,
            color: color.copy(amber).lerp(olive, .35 + moisture * .3).getHex() });
          continue;
        }
        const chance = (.23 + vegetation * .28) * (.34 + drift * .72);
        if (rng() < chance && (!lite || keep > .30)) {
          const scale = .60 + rng() * .42;
          groups.prairie.push({ x, y, scale, spread: 1, angle: rng() * Math.PI * 2, color: color.copy(straw).lerp(olive, moisture * .60 + rng() * .16).lerp(amber, rng() * .12).getHex() });
        }
      }
      const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3();
      const normal = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), yaw = new THREE.Quaternion();
      for (const kind of ['prairie', 'cattail', 'stubble', 'litter'] as const) {
        // Fallen stems are only useful close to the player. Small spatial
        // groups avoid drawing an entire field for a few nearby pieces.
        const partitions = new Map<string, Plant[]>();
        for (const plant of groups[kind]) {
          // Smaller standing-cover groups let distant plants simplify without
          // keeping a whole field corner at the player's close-up detail.
          const cellSize = kind === 'litter' ? 52 : 28;
          const key = kind === 'stubble' ? 'parcel' : `${Math.floor(plant.x / cellSize)},${Math.floor(plant.y / cellSize)}`;
          let partition = partitions.get(key);
          if (!partition) { partition = []; partitions.set(key, partition); }
          partition.push(plant);
        }
        for (const plants of partitions.values()) {
        const mesh = new THREE.InstancedMesh(geometries[kind], material, plants.length);
        for (const [i, plant] of plants.entries()) {
          this.landscape.propertyToWorld(plant.x, plant.y, this.world); this.landscape.surfaceAtProperty(plant.x, plant.y, this.surface);
          normal.set(-this.surface.gradeX, 1, -this.surface.gradeZ).normalize(); rotation.setFromUnitVectors(up, normal);
          yaw.setFromAxisAngle(up, plant.angle); rotation.multiply(yaw);
          const spread = plant.low ? 1.15 : plant.spread ?? 1;
          scale.set(plant.scale * spread, plant.scale * (plant.low ? .30 : plant.height ?? 1), plant.scale * spread);
          position.set(this.world.x, this.surface.height - .022, this.world.z);
          mesh.setMatrixAt(i, matrix.compose(position, rotation, scale)); mesh.setColorAt(i, color.setHex(plant.color));
        }
        mesh.name = `Pheasant ${kind} parcel`; mesh.receiveShadow = true; mesh.computeBoundingSphere(); mesh.computeBoundingBox();
        const range = kind === 'litter' ? (lite ? 18 : 28) : kind === 'cattail' ? (lite ? 230 : 330) : kind === 'stubble' ? (lite ? 95 : 145) : (lite ? 130 : 195);
        const far = kind === 'prairie' || kind === 'cattail' ? distant[kind] : undefined;
        this.batches.push({ mesh, bounds: mesh.boundingBox!.clone().expandByScalar(1), range,
          near: far ? geometries[kind] : undefined, middle: kind === 'prairie' || kind === 'cattail' ? middle[kind] : undefined, far,
          detailRange: lite ? 11 : 22, middleRange: lite ? 34 : 65 });
        this.objects.push(mesh); ctx.scene.add(mesh);
        }
      }
    }
    this.update(ctx);
  }

  update(ctx: Ctx): void {
    // The field clock, not the frame's dt: capture stepping moves it too.
    const dt = Math.max(0, Math.min(.25, ctx.time - this.lastTime));
    this.lastTime = ctx.time;
    this.wind.value = ctx.time;
    // Live hunt front: direction and strength are read every update so a
    // passing front's gradual field change moves the same blades smoothly.
    try {
      const live = this.hunt.huntState(), k = dt > 0 ? 1 - Math.exp(-dt * 1.6) : 1;
      if (Number.isFinite(live.wind)) {
        const turn = Math.atan2(Math.sin(live.wind - this.windAngle), Math.cos(live.wind - this.windAngle));
        this.windAngle += turn * k;
        const cx = Math.cos(this.windAngle), cz = Math.sin(this.windAngle);
        if (Math.abs(cx - this.windDirection.value.x) + Math.abs(cz - this.windDirection.value.y) > 1e-4) this.windDirection.value.set(cx, cz);
      }
      const strength = live.windStrength === 'calm' ? .35 : live.windStrength === 'strong' ? 1.7 : 1;
      this.windStrength.value += (strength - this.windStrength.value) * k;
    } catch { /* no live hunt on a bare review fixture: keep launch wind */ }
    this.hunterPosition.value.set(viewCamera(ctx).position.x, viewCamera(ctx).position.z);
    for (let slot = 0; slot < this.dogBodies.value.length; slot++) {
      const body = this.dogBodies.value[slot];
      if (slot >= this.hunt.dogCount()) {
        // A hawk on its quarry lays the stems flat round the pair.
        const hawk = this.hunt.falconry;
        if (slot === 1 && hawk?.grounded) {
          body.set(hawk.position.x, hawk.position.z, Math.cos(hawk.heading), Math.sin(hawk.heading));
          this.dogReach.value[slot] += (1.7 - this.dogReach.value[slot]) * (1 - Math.exp(-dt * 7));
        } else { body.set(0, 0, 0, 0); this.dogReach.value[slot] = .3; }
        continue;
      }
      this.hunt.dogRenderWorld(ctx.fixedAlpha, this.world, slot);
      const heading = this.hunt.dogRenderHeading(ctx.fixedAlpha, slot);
      body.set(this.world.x, this.world.z, Math.cos(heading), Math.sin(heading));
      this.trackWake(ctx, slot);
      // On point the dog has pressed into the stand: the stems around it lie
      // back a little further, so a hunter walking in sees it sooner.
      const { state, flusher } = this.hunt.dog(slot), still = state === 'pointing' || (state === 'honoring' && !flusher);
      const reach = this.dogReach.value[slot];
      this.dogReach.value[slot] = reach + ((still ? 1.3 : .85) - reach) * Math.min(1, Math.max(0, dt) * (still ? 1.2 : 3));
    }
    for (const batch of this.batches) {
      // Distance to the actual parcel footprint avoids keeping an entire
      // diagonal sphere in the most expensive detail tier.
      const distance = Math.hypot(
        Math.max(batch.bounds.min.x - viewCamera(ctx).position.x, 0, viewCamera(ctx).position.x - batch.bounds.max.x),
        Math.max(batch.bounds.min.z - viewCamera(ctx).position.z, 0, viewCamera(ctx).position.z - batch.bounds.max.z),
      );
      batch.mesh.visible = distance < batch.range;
      if (!batch.mesh.visible) continue;
      batch.mesh.material = distance < 6 || this.stirred(ctx, batch.bounds) ? this.pushed : this.standing;
      if (batch.near && batch.middle && batch.far) {
        const current = batch.mesh.geometry;
        // Separate enter/leave thresholds prevent oscillation at parcel edges.
        if (distance < batch.detailRange - 3) batch.mesh.geometry = batch.near;
        else if (distance > batch.middleRange + 3) batch.mesh.geometry = batch.far;
        else if (distance > batch.detailRange + 3 && distance < batch.middleRange - 3) batch.mesh.geometry = batch.middle;
        else if (current === batch.near && distance > batch.detailRange + 3) batch.mesh.geometry = batch.middle;
        else if (current === batch.far && distance < batch.middleRange - 3) batch.mesh.geometry = batch.middle;
      }
    }
  }

  /** A dog, its wake or a bird just up is among these plants. */
  private stirred(ctx: Ctx, { min, max }: THREE.Box3): boolean {
    const near = (x: number, z: number, reach: number) => x > min.x - reach && x < max.x + reach && z > min.z - reach && z < max.z + reach;
    for (const dog of this.dogBodies.value) if ((dog.z || dog.w) && near(dog.x, dog.y, 3)) return true;
    for (const wake of this.wake.value) if (ctx.time - wake.z < 2.6 && near(wake.x, wake.y, 2)) return true;
    for (const push of this.disturbances.value) if (ctx.time - push.z < 2.5 && near(push.x, push.y, push.w + 1)) return true;
    return false;
  }

  /** Each half metre a dog moves through standing cover leaves a wake. */
  private trackWake(ctx: Ctx, slot: number): void {
    const from = this.wakeFrom[slot], x = this.world.x, z = this.world.z;
    const moved = Number.isNaN(from.x) ? Infinity : Math.hypot(x - from.x, z - from.z);
    if (moved > 4) { from.x = x; from.z = z; from.time = ctx.time; return; }
    if (moved < .5) return;
    const speed = moved / Math.max(.05, ctx.time - from.time);
    from.x = x; from.z = z; from.time = ctx.time;
    this.landscape.worldToProperty(x, z, this.property);
    const stand = pheasantCoverAt(this.landscape.area, this.property.x, this.property.y) ? 1
      : pheasantCoverFringeAt(this.landscape.area, this.property.x, this.property.y);
    if (stand < .2) return;
    // A running dog thrashes the stand; a dog creeping in on scent barely stirs it.
    this.wake.value[this.wakeCursor].set(x, z, ctx.time, stand * THREE.MathUtils.clamp(speed / 4, .3, 1));
    this.wakeCursor = (this.wakeCursor + 1) % this.wake.value.length;
  }

  dispose(ctx: Ctx): void {
    this.abort.abort();
    for (const object of this.objects) { ctx.scene.remove(object); object.dispose(); }
    for (const geometry of this.geometries) geometry.dispose(); for (const material of this.materials) material.dispose();
    this.objects.length = 0; this.batches.length = 0; this.geometries.length = 0; this.materials.length = 0;
  }
}
