import type * as THREE from 'three';

/**
 * The camera the frame is drawn from. `ctx.camera` is the hunter: movement,
 * range, bearings and pickup read it and nothing else may move it. While a
 * detached view is up (the hawk's flight), `ctx.view` is that view, and
 * whatever is only there to be seen or heard follows it: the grass around the
 * eye, the sky, the shadows, detail by distance and the direction of a sound.
 * `ctx.photo` is photo mode's camera, which outranks both while the hunt stands still.
 */
export function viewCamera(ctx: { camera: THREE.PerspectiveCamera; view?: THREE.PerspectiveCamera | null; photo?: THREE.PerspectiveCamera | null }): THREE.PerspectiveCamera {
  return ctx.photo ?? ctx.view ?? ctx.camera;
}
