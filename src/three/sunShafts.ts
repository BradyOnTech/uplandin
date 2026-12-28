import * as THREE from 'three';

/**
 * What the sun gives the air, for the High tier's light shafts
 * (postEffects.ts). The sky writes it with the hour and the weather.
 */
export const SUN_AIR = {
  /** World direction toward the sun. */
  direction: new THREE.Vector3(0, 1, 0),
  /** Linear colour of the lit air. */
  color: new THREE.Color(1, 1, 1),
  /** 0 draws no shafts. */
  strength: 0,
};

/** Shafts need a low sun (long paths through the air, casters across the
 * light) and a clear one: a deck of cloud leaves nothing to cast them. */
export function shaftStrength(sunElevation: number, overcast: number): number {
  const low = 1 - THREE.MathUtils.smoothstep(sunElevation, 14, 52);
  const up = THREE.MathUtils.smoothstep(sunElevation, -1, 3);
  return up * (.25 + .75 * low) * Math.max(0, 1 - overcast * 1.15);
}

export function writeSunAir(direction: THREE.Vector3, glow: THREE.Color, sunElevation: number, overcast: number): void {
  SUN_AIR.direction.copy(direction).normalize();
  SUN_AIR.color.copy(glow);
  SUN_AIR.strength = shaftStrength(sunElevation, overcast);
}
