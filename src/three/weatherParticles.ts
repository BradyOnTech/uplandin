import * as THREE from 'three';
import type { Condition } from '../game/conditions';
import type { Quality } from './engine';
import { gradeUniforms } from './grade';

/**
 * A capped handful of weather near the hunter, in one draw on either tier:
 * rain streaks, snowflakes, or wind-blown chaff (seed heads and leaf bits)
 * on dry days, so the wind reads even with the HUD off. The points live in a
 * box that rides the camera and wrap inside it; their motion is all in the
 * vertex shader, driven by the hunt's wind and the field's clock.
 */

/** Points per tier and kind: small, fixed caps. */
export const WEATHER_PARTICLES: Readonly<Record<Quality, Readonly<Record<'rain' | 'snow' | 'chaff', number>>>> = {
  high: { rain: 900, snow: 520, chaff: 140 },
  lite: { rain: 460, snow: 270, chaff: 72 },
};
/** The box round the hunter, metres. */
const BOX = { x: 18, y: 10, z: 18 };

export type ParticleKind = 'rain' | 'snow' | 'chaff';
export function particleKind(condition: Condition): ParticleKind {
  return condition === 'rain' ? 'rain' : condition === 'snow' ? 'snow' : 'chaff';
}

const VERTEX = /* glsl */`
attribute float aSeed;
uniform vec3 uCamera;
uniform vec2 uWindTravel;
uniform float uTime;
uniform float uKind;
uniform float uSize;
uniform vec3 uBox;
varying float vFade;
varying float vSeed;
varying float vSpin;
void main() {
  vec3 p = position;
  float t = uTime;
  // Wind travel is integrated in JavaScript so a passing front turning the
  // wind changes only the velocity of the particles, never their position.
  vec2 wind = uWindTravel * (uKind < .5 ? .35 : uKind < 1.5 ? .55 : 1.15);
  vec3 moved;
  vSpin = aSeed * 6.2831853 + t * (.35 + aSeed * .65);
  if (uKind < .5) moved = p + vec3(wind.x, -9.0 * t, wind.y);             // rain
  else if (uKind < 1.5) moved = p + vec3(wind.x, -1.1 * t, wind.y);       // snow
  else {
    // Chaff skims and flutters rather than streaking with a growing sine.
    float phase = aSeed * 37.0;
    vec2 flutter = vec2(sin(t * 1.15 + phase), cos(t * .9 + phase * 1.3)) * .26;
    moved = p + vec3(wind.x + flutter.x, .16 * sin(t * 1.3 + phase), wind.y + flutter.y);
  }
  if (uKind > .5) moved.xz += vec2(sin(t * .9 + aSeed * 31.0), cos(t * .7 + aSeed * 17.0)) * (uKind < 1.5 ? .6 : .25);
  // Wrap inside the box round the hunter.
  vec3 local = mod(moved - uCamera + uBox * .5, uBox) - uBox * .5;
  // Chaff skims the grass; rain and snow fill the air.
  if (uKind > 1.5) local.y = mod(local.y, 3.2) - 1.4;
  vec4 mv = viewMatrix * vec4(uCamera + local, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = -mv.z;
  vFade = smoothstep(.6, 2.0, d) * (1.0 - smoothstep(uBox.x * .36, uBox.x * .5, length(local.xz)));
  vSeed = aSeed;
  gl_PointSize = uSize * (uKind < .5 ? 1.6 : 1.0) / max(d, .5);
}`;

const FRAGMENT = /* glsl */`
uniform float uKind;
uniform vec3 uColor;
uniform float uOpacity;
varying float vFade;
varying float vSeed;
varying float vSpin;
void main() {
  vec2 q = gl_PointCoord - .5;
  float a;
  vec3 col = uColor;
  if (uKind < .5) a = (1.0 - smoothstep(.012, .045, abs(q.x))) * (1.0 - smoothstep(.25, .5, abs(q.y)));    // a fine streak
  else if (uKind < 1.5) a = 1.0 - smoothstep(.2, .5, length(q));                                            // a flake
  else {
    // A tumbling, tapered grass fleck with a soft edge and a lit side —
    // never a solid rectangular point sprite.
    float cs = cos(vSpin), sn = sin(vSpin);
    vec2 p = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y);
    float along = p.y / .42;
    float taper = max(0.0, 1.0 - along * along);
    float x = p.x + p.y * p.y * (vSeed - .5) * 1.2;
    float halfW = .075 * pow(taper, .72) + .012;
    float edge = 1.0 - smoothstep(halfW * .35, halfW, abs(x));
    float tips = 1.0 - smoothstep(.82, 1.0, abs(along));
    a = edge * tips;
    float lit = smoothstep(-halfW, halfW, x);
    col = uColor * mix(.74, 1.28, lit) * mix(.88, 1.08, vSeed);
  }
  a *= vFade * uOpacity;
  if (a < .02) discard;
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface WeatherParticles {
  points: THREE.Points;
  kind: ParticleKind;
  count: number;
  update(camera: THREE.Vector3, wind: { x: number; z: number; strength: number }, time: number, light: THREE.Color): void;
  dispose(): void;
}

/** Build the hunt's weather points for a condition on a tier. */
export function createWeatherParticles(condition: Condition, quality: Quality, seed = 1): WeatherParticles {
  const kind = particleKind(condition), count = WEATHER_PARTICLES[quality][kind];
  let s = seed >>> 0;
  const rand = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const positions = new Float32Array(count * 3), seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rand() - .5) * BOX.x; positions[i * 3 + 1] = (rand() - .5) * BOX.y; positions[i * 3 + 2] = (rand() - .5) * BOX.z;
    seeds[i] = rand();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  const color = new THREE.Color(kind === 'rain' ? 0xb8c2cc : kind === 'snow' ? 0xf2f4f6 : 0xb79c6a);
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, fog: false,
    uniforms: {
      uCamera: { value: new THREE.Vector3() }, uWindTravel: { value: new THREE.Vector2() },
      uTime: { value: 0 }, uKind: { value: kind === 'rain' ? 0 : kind === 'snow' ? 1 : 2 },
      uSize: { value: kind === 'rain' ? 90 : kind === 'snow' ? 34 : 32 }, uBox: { value: new THREE.Vector3(BOX.x, BOX.y, BOX.z) },
      uColor: { value: color.clone() }, uOpacity: { value: kind === 'rain' ? .34 : kind === 'snow' ? .9 : .85 },
      ...gradeUniforms(),
    },
  });
  const points = new THREE.Points(geometry, material);
  points.name = `weather ${kind}`;
  points.frustumCulled = false;
  points.renderOrder = 20;
  const u = material.uniforms;
  const windTravel = new THREE.Vector2();
  let lastTime = 0;
  return {
    points, kind, count,
    update(camera, wind, time, light) {
      (u.uCamera.value as THREE.Vector3).copy(camera);
      const dt = time - lastTime;
      if (dt > 0) {
        const speed = 2 + 9 * wind.strength;
        windTravel.x += wind.x * speed * dt;
        windTravel.y += wind.z * speed * dt;
        lastTime = time;
      } else if (dt < 0) {
        // A reset or new hunt clock restarts wind travel without a jump.
        windTravel.set(0, 0);
        lastTime = time;
      }
      (u.uWindTravel.value as THREE.Vector2).copy(windTravel);
      u.uTime.value = time;
      (u.uColor.value as THREE.Color).copy(color).multiply(light);
      if (kind === 'chaff') u.uOpacity.value = .85 * Math.min(1, wind.strength * 1.6);
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
