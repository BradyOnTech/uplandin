import type { Ctx, Subsystem } from '../engine';
import type { Hunt3DSystem } from './hunt3d';
import type { PlayerSystem } from './player';

/** How soft the far field goes while looking closer, as a share of the
 * picture's height. Enough to lift a dog off the cover, never enough to
 * hide a bird getting up behind it. */
export const LOOK_BLUR = .0042;
/** Within this of the middle of the view, the dog is what is being studied. */
const STUDY_COS = Math.cos(14 * Math.PI / 180);

/** What the eye is on, in metres: the dog when it is near the middle of the
 * view, otherwise the ground the view falls on, or the distance. */
export function studyDistance(eye: { x: number; y: number; z: number }, look: { x: number; y: number; z: number },
  dog: { x: number; y: number; z: number } | null, ground: number): number {
  if (dog) {
    const dx = dog.x - eye.x, dy = dog.y - eye.y, dz = dog.z - eye.z, distance = Math.hypot(dx, dy, dz);
    if (distance > .5 && (dx * look.x + dy * look.y + dz * look.z) / distance > STUDY_COS) return distance;
  }
  return look.y < -.01 ? Math.min(60, Math.max(1.5, (eye.y - ground) / -look.y)) : 60;
}

/** Looking closer focuses the picture on what is being studied (High). */
export class LensSystem implements Subsystem {
  readonly id = 'lens';
  private focus = 20;
  constructor(private readonly write: (focus: number, blur: number) => void) {}
  init(): void {}
  update(ctx: Ctx, dt: number): void {
    if (ctx.photo) return;
    const look = ctx.get<PlayerSystem>('player').lookCloser;
    if (look <= .001) { this.write(this.focus, 0); return; }
    const hunt = ctx.get<Hunt3DSystem>('hunt3d'), at = hunt.dogRenderWorld(ctx.fixedAlpha, { x: 0, z: 0 });
    const eye = ctx.camera.position, e = ctx.camera.matrixWorld.elements;
    const terrain = ctx.get<Subsystem & { heightAt(x: number, z: number): number }>('terrain');
    const target = studyDistance(eye, { x: -e[8], y: -e[9], z: -e[10] },
      { x: at.x, y: terrain.heightAt(at.x, at.z) + .45, z: at.z }, terrain.heightAt(eye.x, eye.z));
    // Focus pulls in steps of distance's logarithm, as a lens does.
    this.focus *= (target / this.focus) ** (1 - Math.exp(-9 * dt));
    this.write(this.focus, LOOK_BLUR * look * look);
  }
}
