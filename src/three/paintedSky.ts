import * as THREE from 'three';
import { GRADE, GRADE_TONE_GLSL } from './grade';
import { ATMOSPHERE } from './atmosphere';

/**
 * The sky, painted once (phone tier).
 *
 * The dome's shader builds every cloud out of dozens of soft puffs at every
 * pixel, sixty times a second, behind a field that hides half of it; and
 * nothing in it moves. Here the same shader paints the six sides of a box, in
 * finished screen colour, and the dome shows that until the hour, the weather
 * or the look changes.
 */
const SIDE = 768;
/** At most this often (s): a passing front eases its cloud in over a while. */
const AGAIN = .6;
/** The grade's last slot is the window's size, which the picture has no part of. */
const GRADED = 24;

const SHOW = /* glsl */`
uniform samplerCube uPainted;
varying vec3 vPos;
void main() {
  vec3 col = textureCube(uPainted, vPos).rgb * uplandVignette();
  col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) * (1.5 / 255.0);
  gl_FragColor = vec4(col, 1.0);
}`;

/** A change in the day's numbers too small to see, and one too big to ease in. */
const SEEN = .004, SUDDEN = .08;
/** The largest step any number took, in units or as a share of itself. */
export function skyChange(was: readonly number[], now: readonly number[]): number {
  if (was.length !== now.length) return Infinity;
  let most = 0;
  for (let i = 0; i < now.length; i++) most = Math.max(most, Math.abs(now[i] - was[i]) / Math.max(1, Math.abs(was[i])));
  return most;
}

/** The dome's own shader, ending in graded screen colour instead of light. */
export function paintedSkyShader(fragment: string): string {
  const end = '  #include <tonemapping_fragment>\n  #include <colorspace_fragment>';
  if (fragment.split(end).length !== 2) throw new Error('the sky shader no longer ends in its tone mapping');
  return fragment.replace('void main() {', `uniform float uExposure;\n${GRADE_TONE_GLSL}\nvoid main() {`)
    .replace(end, '  gl_FragColor.rgb = clamp(uplandGradeTone(gl_FragColor.rgb, uExposure), 0.0, 1.0);');
}

export class PaintedSky {
  /** Shows the picture; give it to the dome. */
  readonly material: THREE.ShaderMaterial;
  private readonly target = new THREE.WebGLCubeRenderTarget(SIDE, { generateMipmaps: false, depthBuffer: false });
  private readonly eye = new THREE.CubeCamera(1, 2000, this.target);
  private readonly scene = new THREE.Scene();
  private readonly brush: THREE.ShaderMaterial;
  private seen: readonly number[] = [];
  private next = -1;
  /** Sides still to paint of a slow change, last first. */
  private left: number[] = [];
  /** How many times it has been painted. */
  paintings = 0;

  /** `sky` is the dome's own material; its uniforms go on describing the day. */
  constructor(private readonly sky: THREE.ShaderMaterial, geometry: THREE.BufferGeometry) {
    this.brush = new THREE.ShaderMaterial({ vertexShader: sky.vertexShader, fragmentShader: paintedSkyShader(sky.fragmentShader),
      uniforms: { ...sky.uniforms, uExposure: { value: 1 } }, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false });
    const dome = new THREE.Mesh(geometry, this.brush); dome.frustumCulled = false;
    this.scene.add(dome, this.eye);
    this.material = new THREE.ShaderMaterial({ vertexShader: sky.vertexShader, fragmentShader: SHOW,
      uniforms: { uPainted: { value: this.target.texture }, uplandGrade: { value: GRADE } }, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false });
  }

  /** Paint it again if the day has changed. `time` is the field's clock; a
   * step of nothing (`still`) is a staged view and must be right at once. */
  update(renderer: THREE.WebGLRenderer, time: number, still: boolean): void {
    if (renderer.coordinateSystem === undefined) return; // nothing to paint with (a test's stand-in)
    if (!still && this.left.length) return this.side(renderer, this.left.pop()!);
    if (!still && time < this.next) return;
    const now = this.day(renderer.toneMappingExposure), change = skyChange(this.seen, now);
    if (still ? change === 0 : change < SEEN) return;
    this.seen = now; this.next = time + AGAIN; this.paintings++;
    this.brush.uniforms.uExposure.value = renderer.toneMappingExposure;
    // A new hour is a new picture; a drift takes a side a frame, so that no
    // one frame pays for six.
    if (still || change > SUDDEN) { this.left = []; this.eye.update(renderer, this.scene); }
    else this.left = [5, 4, 3, 2, 1, 0];
  }

  private side(renderer: THREE.WebGLRenderer, side: number): void {
    const target = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), level = renderer.getActiveMipmapLevel();
    renderer.setRenderTarget(this.target, side);
    renderer.render(this.scene, this.eye.children[side] as THREE.Camera);
    renderer.setRenderTarget(target, face, level);
  }

  /** Every number the picture depends on. */
  private day(exposure: number): number[] {
    const values: number[] = [exposure, ...GRADE.subarray(0, GRADED), ...ATMOSPHERE];
    for (const { value } of Object.values(this.sky.uniforms)) {
      if (typeof value === 'number') values.push(value);
      else if (value instanceof THREE.Color) values.push(value.r, value.g, value.b);
      else if (value instanceof THREE.Vector2 || value instanceof THREE.Vector3) values.push(...value.toArray());
      else if (value instanceof THREE.Texture) values.push(value.version);
    }
    return values;
  }

  dispose(): void { this.target.dispose(); this.brush.dispose(); this.material.dispose(); }
}
