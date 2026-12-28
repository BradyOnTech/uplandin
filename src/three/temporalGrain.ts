import type * as THREE from 'three';

/**
 * The one moving part of every dissolve in the field. Fading cover drops
 * fragments on a fixed screen pattern, which reads as a mesh of dots. While
 * the High tier averages frames (temporalResolve.ts), the pattern steps by
 * the golden ratio every frame, so the average is a true see-through fade.
 * The shift stays 0 without that averaging (Lightweight, `?taa=off`): there
 * the pattern must hold still, or the fades would crawl.
 */
export const GRAIN_SHIFT = { value: 0 };

/** `uplandGrain(t)`: a dissolve threshold in [0, 1), moved to this frame. */
export const GRAIN_GLSL = /* glsl */`
#ifndef UPLAND_GRAIN
#define UPLAND_GRAIN
uniform float uGrainShift;
float uplandGrain(float t) { return fract(t + uGrainShift); }
#endif
`;

export function shareGrain(shader: { uniforms: Record<string, THREE.IUniform> }): void {
  shader.uniforms.uGrainShift = GRAIN_SHIFT;
}

const GOLDEN = .6180339887498949;
/** The grain of the nth averaged frame. */
export function grainAt(frame: number): number { return (frame * GOLDEN) % 1; }
