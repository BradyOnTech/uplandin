import * as THREE from 'three';

/**
 * Delivery to hand. The dog squares up about a stride ahead with the bird
 * held high; the hunter's free hand opens and reaches to the offered mouth,
 * takes the bird with the palm supporting it, carries it back to be looked
 * over, and slips it into the game bag. The gun stays in his right hand,
 * muzzle up and away from the dog. The camera belongs to the player
 * throughout: no turn, pitch, zoom or cut. Real time; a bird getting up, a
 * mount or a reload cuts it short at once.
 */
export const HANDOFF = {
  /** The hand leaves the forend and opens to reach the offered bird. */
  reachS: .55,
  /** Longest wait at reach for the dog to give the bird. */
  waitMaxS: 1.6,
  /** The hand carries the offered bird back from the mouth into admire. */
  liftS: .5,
  /** Looking it over. */
  admireS: 1.35,
  /** Down into the game bag. */
  stowS: .45,
  /** The hand back on the forend. */
  returnS: .35,
  /** Legacy lift-arc height (m); the live hand carries the bird from the mouth. */
  takeArcM: .14,
  /** Only a dog this close (m, eye to mouth) is delivering to this hunter.
   * Covers the bounded presentation, dog stop tolerance and blocked fallbacks. */
  reachM: 2.9,
} as const;

/** Bounded delivery presentation: the dog stops close enough for a
 * believable hand reach, then pauses while the bird is taken and admired. */
export const HANDOFF_PRESENT = {
  aheadM: 1.15,
  pauseS: HANDOFF.liftS + HANDOFF.admireS,
} as const;

export type HandoffPhase = 'reach' | 'wait' | 'lift' | 'admire' | 'stow' | 'return' | 'done';

/** The bird reaches the palm by this share of the 0.5 s lift (about 0.37 s);
 * the hand then follows through to the admire pose with the bird already seated. */
export const LIFT_CONTACT_SHARE = .74;

/** Which beat of the hand-off this is, and how far through it (0..1). */
export function handoffBeat(t: number, releasedAt: number | null): { phase: HandoffPhase; k: number } {
  if (t < HANDOFF.reachS) return { phase: 'reach', k: Math.max(0, t) / HANDOFF.reachS };
  if (releasedAt === null) return { phase: 'wait', k: 1 };
  let r = t - Math.max(releasedAt, HANDOFF.reachS);
  if (r < 0) return { phase: 'wait', k: 1 };
  const beats = [['lift', HANDOFF.liftS], ['admire', HANDOFF.admireS], ['stow', HANDOFF.stowS], ['return', HANDOFF.returnS]] as const;
  for (const [phase, span] of beats) {
    if (r < span) return { phase, k: r / span };
    r -= span;
  }
  return { phase: 'done', k: 1 };
}

/** How fully the gun is carried in the right hand alone (0 both hands). */
export function oneHanded(beat: { phase: HandoffPhase; k: number }): number {
  const ease = (x: number) => THREE.MathUtils.smoothstep(x, 0, 1);
  if (beat.phase === 'reach') return ease(beat.k / .55);
  if (beat.phase === 'return') return 1 - ease(beat.k);
  return beat.phase === 'done' ? 0 : 1;
}

// Camera-space poses for the free hand (its grip point and orientation).
/** Open receiving palm orientation; the live hand reaches the actual offered
 *  mouth, while its fallback display point stays low and left of centre. */
export const RECEIVE_HAND = { position: new THREE.Vector3(-.16, -.30, -.66), rotation: new THREE.Euler(.68, -.20, .10, 'YXZ') };
/** Looking the bird over: low and left, so the dog stays readable in the
 * centre of the view while the bird is turned toward the eye. */
export const ADMIRE_HAND = { position: new THREE.Vector3(-.29, -.21, -.71), rotation: new THREE.Euler(.48, -.30, .08, 'YXZ') };
/** Short viewports (phones in landscape) raise the palm and the held bird
 * above the lower edge and the left-hand HUD / thumb zone. */
export const RECEIVE_HAND_SHORT = { position: new THREE.Vector3(-.15, -.235, -.66), rotation: RECEIVE_HAND.rotation };
export const ADMIRE_HAND_SHORT = { position: new THREE.Vector3(-.23, -.13, -.70), rotation: ADMIRE_HAND.rotation };
/** The game bag: low behind the left hip, out of view. */
export const STOW_HAND = { position: new THREE.Vector3(-.32, -.62, -.02), rotation: new THREE.Euler(-.4, .5, .3, 'YXZ') };
/** Narrow screens pull a camera-space hand pose inward so it never leaves the
 * frame; wide screens keep the full composition. */
export function handoffAspectScale(aspect: number): number {
  const safe = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  return THREE.MathUtils.clamp(safe / (16 / 9), .5, 1);
}
/** A phone-height landscape view uses the raised receive/admire composition. */
export function handoffShortViewport(height: number): boolean {
  return Number.isFinite(height) && height > 0 && height <= 480;
}
/** The gun in the right hand alone, in the hunter's body frame (not the head's):
 * held at the wrist, muzzle up and out to the right, clear of the dog. */
export const ONE_HAND_GUN = { position: new THREE.Vector3(.28, -.36, -.30), rotation: new THREE.Euler(.62, -.66, -.55, 'YXZ') };
