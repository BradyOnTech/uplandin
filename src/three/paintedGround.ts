import * as THREE from 'three';
import { CORNER, cornersInstalled } from './cornerLight';
import type { Ctx } from './engine';
import { viewCamera } from './viewCamera';

/**
 * The ground, painted around the hunter as they walk (phone tier).
 *
 * A second speed test on an iPhone 15 (January 2027) put the whole of what was
 * left on the ground: without it the field ran at a full sixty frames a second.
 * Soil, litter, stones, stems, furrows and the small light and shade on them
 * were all worked out from nothing, for every pixel of every frame, though they
 * never change. Here the ground's own shader paints them once, looking straight
 * down, and a pixel takes two looks at the result.
 *
 * The picture is ten squares of the same size, one over another, each covering
 * twice the ground of the last: half a centimetre to the texel underfoot, two
 * and a half metres at the horizon. Each follows the hunter. What comes into a square is
 * painted over what left it on the other side (the square repeats, so nothing
 * has to be moved), a strip at a time.
 *
 * What is painted is how far the ground departs from its own corner colour, as
 * a share, on the screen's scale: light, weather and fog are the corners' part
 * (cornerLight.ts).
 */
const SIDE = 1024;
const LEVELS = 10;
/** Metres to a texel in the smallest square. */
const FINEST = .005;
/** A square moves this many texels at a time. */
const STRIDE = 16;
/** How far from the hunter a square can be read, in its texels: what is left
 * after it has lagged half a stride behind, and the blend at its edge. */
const REACH = SIDE / 2 - STRIDE / 2 - 4;
/** Shader numbers that follow the eye or the clock. The corners see to the
 * sun's sheen and the clouds; the picture has none of it. */
const STILL = ['uSunK', 'uSunEmit', 'uCoolK', 'uCloudShK', 'uKitWindStrength', 'uKitTime', 'uCloudT'];

export type Span = [from: number, to: number];
/** Cut a run of texels where the square repeats: [from, to) in the world, and where in the square each piece goes. */
export function wrapped([from, to]: Span, side = SIDE): { from: number; to: number; at: number }[] {
  const pieces: { from: number; to: number; at: number }[] = [];
  for (let a = from; a < to;) {
    const at = (a % side + side) % side, b = Math.min(to, a + side - at);
    pieces.push({ from: a, to: b, at }); a = b;
  }
  return pieces;
}
/** What must be painted when a square's middle moves: the whole of it, or the strips it has uncovered. */
export function uncovered(was: readonly [number, number] | null, now: readonly [number, number], side = SIDE): [x: Span, y: Span][] {
  const half = side / 2, whole = (i: 0 | 1): Span => [now[i] - half, now[i] + half];
  if (!was || Math.abs(now[0] - was[0]) >= side || Math.abs(now[1] - was[1]) >= side) return [[whole(0), whole(1)]];
  const fresh = (i: 0 | 1): Span | null => now[i] > was[i] ? [was[i] + half, now[i] + half] : now[i] < was[i] ? [now[i] - half, was[i] - half] : null;
  const strips: [Span, Span][] = [], x = fresh(0), y = fresh(1);
  if (x) strips.push([x, whole(1)]);
  if (y) strips.push([whole(0), y]);
  return strips;
}

const LOOK = /* glsl */`
uniform highp sampler2DArray uGroundPaint;
uniform vec2 uGroundPaintAt;
vec3 uplandGroundPaint(vec2 world) {
  vec2 away = abs(world - uGroundPaintAt);
  float far = max(away.x, away.y) / ${(REACH * FINEST).toFixed(4)};
  float span = sqrt(length(dFdx(world)) * length(dFdy(world))) / ${FINEST.toFixed(4)};
  float level = clamp(log2(max(max(far * 2.0, span), 1.0)), 0.0, ${(LEVELS - 1).toFixed(1)}), low = floor(level);
  vec2 at = vec2(world.x, -world.y) / (${(SIDE * FINEST).toFixed(4)} * exp2(low));
  vec3 paint = textureLod(uGroundPaint, vec3(at, low), 0.0).rgb;
  paint = mix(paint, textureLod(uGroundPaint, vec3(at * .5, min(low + 1.0, ${(LEVELS - 1).toFixed(1)})), 0.0).rgb, smoothstep(.55, 1.0, level - low) * step(low, ${(LEVELS - 1.5).toFixed(1)}));
  return mix(paint * 2.0, vec3(1.0), smoothstep(${(2 ** (LEVELS - 1) * .8).toFixed(1)}, ${(2 ** (LEVELS - 1)).toFixed(1)}, far));
}`;

type Shader = { vertexShader: string; fragmentShader: string; uniforms: Record<string, THREE.IUniform> };

/** The ground's own shader, ending as soon as it knows its colour. */
export function groundBrush(fragment: string): string {
  const painted = '#include <alphamap_fragment>';
  if (!fragment.includes(painted)) throw new Error('the ground shader no longer reads as expected');
  return fragment.replace('#include <common>', `#include <common>
varying vec3 vBrushAt;
uniform float uBrushReach;
// It paints itself as seen from this far off.
#define cameraPosition ( vBrushAt + vec3( uBrushReach, 0.0, 0.0 ) )`)
    .replace(painted, `{
  vec3 plain = max( diffuse * vColor.rgb, vec3( 1e-4 ) );
  gl_FragColor = vec4( pow( clamp( diffuseColor.rgb / plain, .02, 3.05 ), vec3( .62 ) ) * .5, 1.0 );
  return;
}
${painted}`);
}

/** The same material with its own painting left out and the picture in its place. */
export function groundShown(plain: string, own: string): string {
  const defines = /^(?:#define .*\n)*/.exec(own)![0];
  return `${defines}#define ${CORNER}_PAINT uplandGroundPaint( ( cameraPosition + vFogRay ).xz )\n${plain.replace('#include <common>', `#include <common>\n${LOOK}`)}`;
}

export class PaintedGround {
  private readonly target = new THREE.WebGLArrayRenderTarget(SIDE, SIDE, LEVELS, { depthBuffer: false, generateMipmaps: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  private readonly eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 6000);
  private readonly fine = new THREE.Scene();
  private readonly coarse = new THREE.Scene();
  private readonly suns = [new THREE.DirectionalLight(), new THREE.DirectionalLight()];
  private readonly brush: THREE.MeshLambertMaterial;
  private readonly reach = { value: 1 };
  private readonly at = { value: new THREE.Vector2(1e9, 1e9) };
  private readonly middles: ([number, number] | null)[] = Array.from({ length: LEVELS }, () => null);
  private readonly sunWay = new THREE.Vector3();
  private sun: THREE.DirectionalLight | null = null;
  /** Texels painted so far. */
  painted = 0;

  /** Null on High, where the ground goes on painting itself. `near` and `far`
   * are its meshes close by and beyond, each list covering all the ground. */
  static over(ctx: Ctx, material: THREE.MeshLambertMaterial, near: readonly THREE.Mesh[], far: readonly THREE.Mesh[], nearReach: number): PaintedGround | null {
    return ctx.quality === 'lite' && cornersInstalled() ? new PaintedGround(material, near, far, nearReach) : null;
  }

  private constructor(material: THREE.MeshLambertMaterial, near: readonly THREE.Mesh[], far: readonly THREE.Mesh[], private readonly nearReach: number) {
    const own = material.onBeforeCompile, key = material.customProgramCacheKey.call(material);
    this.brush = new THREE.MeshLambertMaterial({ vertexColors: true, blending: THREE.NoBlending, depthTest: false, depthWrite: false });
    this.brush.onBeforeCompile = (shader, renderer) => {
      own.call(material, shader, renderer);
      for (const name of STILL) if (shader.uniforms[name]) shader.uniforms[name] = { value: 0 };
      shader.uniforms.uBrushReach = this.reach;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBrushAt;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBrushAt = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
      shader.fragmentShader = groundBrush(shader.fragmentShader);
    };
    this.brush.customProgramCacheKey = () => `ground-brush-${key}`;
    material.onBeforeCompile = (shader: Shader, renderer: THREE.WebGLRenderer) => {
      const plain = shader.fragmentShader;
      own.call(material, shader as never, renderer);
      shader.uniforms.uGroundPaint = { value: this.target.texture }; shader.uniforms.uGroundPaintAt = this.at;
      shader.fragmentShader = groundShown(plain, shader.fragmentShader);
    };
    material.customProgramCacheKey = () => `ground-shown-${key}`;
    material.needsUpdate = true;
    for (const [scene, meshes, sun] of [[this.fine, near, this.suns[0]], [this.coarse, far, this.suns[1]]] as const) {
      for (const mesh of meshes) {
        const copy = new THREE.Mesh(mesh.geometry, this.brush);
        mesh.updateWorldMatrix(true, false); copy.matrix.copy(mesh.matrixWorld); copy.matrixAutoUpdate = false;
        scene.add(copy);
      }
      scene.add(sun, sun.target);
    }
    this.eye.rotation.x = -Math.PI / 2;
  }

  /** Before the field is drawn: paint whatever ground has come into reach. */
  update(ctx: Ctx): void {
    const { renderer } = ctx, eye = viewCamera(ctx).position;
    if (renderer.coordinateSystem === undefined) return; // nothing to paint with (a test's stand-in)
    this.followSun(ctx.scene);
    if (!this.sun) return; // still being built
    this.at.value.set(eye.x, eye.z);
    let begun: { target: THREE.WebGLRenderTarget | null; face: number; level: number; clear: boolean } | null = null;
    for (let level = 0; level < LEVELS; level++) {
      const texel = FINEST * 2 ** level, was = this.middles[level];
      const now: [number, number] = [Math.round(eye.x / texel / STRIDE) * STRIDE, Math.round(-eye.z / texel / STRIDE) * STRIDE];
      if (was && was[0] === now[0] && was[1] === now[1]) continue;
      begun ??= { target: renderer.getRenderTarget(), face: renderer.getActiveCubeFace(), level: renderer.getActiveMipmapLevel(), clear: renderer.autoClear };
      renderer.autoClear = false;
      for (const [xs, ys] of uncovered(was, now)) this.paint(renderer, level, texel, xs, ys);
      this.middles[level] = now;
    }
    if (begun) { renderer.autoClear = begun.clear; renderer.setRenderTarget(begun.target, begun.face, begun.level); }
  }

  /** The small light and shade on soil and stones is painted in, so a new
   * hour is a new picture. */
  private followSun(scene: THREE.Scene): void {
    if (!this.sun?.parent) { this.sun = null; scene.traverse(object => { const light = object as THREE.DirectionalLight; if (!this.sun && light.isDirectionalLight && light.castShadow) this.sun = light; }); }
    if (!this.sun) return;
    const way = this.sun.position.clone().sub(this.sun.target.position).normalize();
    if (way.dot(this.sunWay) > .9995) return;
    this.sunWay.copy(way); this.middles.fill(null);
    for (const light of this.suns) { light.position.copy(way); light.color.copy(this.sun.color); }
  }

  private paint(renderer: THREE.WebGLRenderer, level: number, texel: number, xs: Span, ys: Span): void {
    const { eye, target } = this;
    this.reach.value = REACH * texel * .7;
    for (const x of wrapped(xs)) for (const y of wrapped(ys)) {
      const w = x.to - x.from, h = y.to - y.from;
      eye.right = w * texel / 2; eye.left = -eye.right; eye.top = h * texel / 2; eye.bottom = -eye.top;
      eye.position.set((x.from + w / 2) * texel, 3000, -(y.from + h / 2) * texel);
      eye.updateProjectionMatrix();
      target.viewport.set(x.at, y.at, w, h);
      renderer.setRenderTarget(target, level);
      renderer.render(SIDE / 2 * texel <= this.nearReach ? this.fine : this.coarse, eye);
      this.painted += w * h;
    }
  }

  dispose(): void { this.target.dispose(); this.brush.dispose(); }
}
