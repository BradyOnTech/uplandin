import * as THREE from 'three';

/**
 * Temporal resolve for the High tier: each frame is drawn a fraction of a
 * pixel aside and blended into the frames before it, carried to where that
 * ground stands now. It smooths thin grass and distant fences, turns dither
 * into real transparency (temporalGrain.ts) and quiets the noise in the
 * occlusion and the light shafts.
 *
 * Nothing in the field writes motion vectors. Ground and cover are carried
 * by depth and the camera; anything that moves by itself (a bird, the dog, a
 * swaying stem) is caught by the history clamp: where the old colour falls
 * outside what the new frame shows around that pixel, the new frame takes
 * over at once. A rising bird therefore stays sharp instead of smearing. The
 * gun rides with the camera, so nothing solid inside `HELD_METRES` is carried.
 */
export const HELD_METRES = 1.15;

/** Camera moves past these in one frame are cuts (a new pose, the hawk's
 * view, a respawn): the history starts over. */
export const CUT_METRES = 2.5;
export const CUT_RADIANS = .6;

/** Halton (2, 3) offsets in pixels, -.5 to .5. */
export function jitterAt(frame: number, out = { x: 0, y: 0 }): { x: number; y: number } {
  const halton = (index: number, base: number) => {
    let f = 1, r = 0;
    for (let i = index; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); }
    return r;
  };
  const i = (frame % 16) + 1;
  out.x = halton(i, 2) - .5; out.y = halton(i, 3) - .5;
  return out;
}

export function isCut(previous: { position: THREE.Vector3; quaternion: THREE.Quaternion }, position: THREE.Vector3, quaternion: THREE.Quaternion): boolean {
  return previous.position.distanceTo(position) > CUT_METRES || previous.quaternion.angleTo(quaternion) > CUT_RADIANS;
}

export const RESOLVE_FRAGMENT = /* glsl */`
uniform sampler2D tCurrent;
uniform sampler2D tDepth;
uniform sampler2D tHistory;
uniform mat4 uReproject;
uniform vec2 uSize;
uniform float uNear;
uniform float uFar;
uniform float uFresh;
varying vec2 vUv;

float metres(float depth) { return uNear * uFar / (uFar - depth * (uFar - uNear)); }
// Weigh by brightness, or one glint in the grass rules the whole average.
vec3 press(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 release(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }
vec3 toYCoCg(vec3 c) { return vec3(dot(c, vec3(.25, .5, .25)), dot(c, vec3(.5, 0.0, -.5)), dot(c, vec3(-.25, .5, -.25))); }
vec3 fromYCoCg(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }

// Catmull-Rom in five bilinear taps: a plain bilinear history softens a
// little more every frame the hunter walks.
vec3 historyAt(vec2 uv) {
  vec2 p = uv * uSize, c = floor(p - .5) + .5, f = p - c;
  vec2 w0 = f * (-.5 + f * (1.0 - .5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-.5 + .5 * f);
  vec2 w12 = w1 + w2, t0 = (c - 1.0) / uSize, t3 = (c + 2.0) / uSize, t12 = (c + w2 / w12) / uSize;
  vec4 sum = vec4(texture2D(tHistory, vec2(t12.x, t0.y)).rgb, 1.0) * w12.x * w0.y;
  sum += vec4(texture2D(tHistory, vec2(t0.x, t12.y)).rgb, 1.0) * w0.x * w12.y;
  sum += vec4(texture2D(tHistory, t12).rgb, 1.0) * w12.x * w12.y;
  sum += vec4(texture2D(tHistory, vec2(t3.x, t12.y)).rgb, 1.0) * w3.x * w12.y;
  sum += vec4(texture2D(tHistory, vec2(t12.x, t3.y)).rgb, 1.0) * w12.x * w3.y;
  return max(sum.rgb / sum.a, 0.0);
}

void main() {
  vec2 texel = 1.0 / uSize;
  vec3 current = press(max(texture2D(tCurrent, vUv).rgb, 0.0));
  if (uFresh > .5) { gl_FragColor = vec4(release(current), 1.0); return; }

  // The nearest surface around the pixel decides where it came from, so an
  // edge travels with what stands in front.
  vec2 at = vUv; float depth = texture2D(tDepth, vUv).x;
  vec3 mean = vec3(0.0), square = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 uv = vUv + vec2(float(x), float(y)) * texel;
    float d = texture2D(tDepth, uv).x;
    if (d < depth) { depth = d; at = uv; }
    vec3 c = toYCoCg(press(max(texture2D(tCurrent, uv).rgb, 0.0)));
    mean += c; square += c * c;
  }
  mean /= 9.0;
  vec3 spread = sqrt(max(square / 9.0 - mean * mean, 0.0));

  // Leaves at the eye write less than a full alpha (foliageMask.ts); only
  // the gun and hands are both this near and solid.
  bool held = metres(depth) < ${HELD_METRES.toFixed(2)} && texture2D(tCurrent, vUv).a > .9;
  vec2 before = vUv;
  if (!held) {
    vec4 was = uReproject * vec4(vec3(at, depth) * 2.0 - 1.0, 1.0);
    before = vUv + (was.xy / was.w * .5 + .5) - at;
  }
  if (any(lessThan(before, vec2(0.0))) || any(greaterThan(before, vec2(1.0)))) { gl_FragColor = vec4(release(current), 1.0); return; }

  vec3 history = toYCoCg(press(historyAt(before)));
  vec3 reach = spread * 1.25 + .0015;
  vec3 off = history - mean, unit = abs(off / reach);
  float over = max(unit.x, max(unit.y, unit.z));
  vec3 kept = over > 1.0 ? mean + off / over : history;
  // Far outside what stands here now: something moved by itself.
  float changed = smoothstep(1.4, 4.0, over) * smoothstep(.012, .06, length(history - kept));
  float take = mix(held ? .28 : .09, .62, changed);
  gl_FragColor = vec4(release(mix(fromYCoCg(kept), current, take)), 1.0);
}`;
