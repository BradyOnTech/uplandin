import * as THREE from 'three';
import { huntAssists } from '../assistsRuntime';
import { playDogBreath } from '../../audio';
import type { Ctx, Subsystem } from '../engine';
import { viewCamera } from '../viewCamera';
import type { GeneratedDogSystem } from './generatedDog';
import type { Hunt3DSystem } from './hunt3d';

/** It is asked for once in a while, not all the way through a hunt (s). */
const AGAIN_S = 9;
/** How directly the handler must be looking at the dog (cosine, on the ground). */
const FACING = .62;

/**
 * A word for the dog. While a flushing dog sits ready beside a point, the word
 * is to send it in. Otherwise, when it stands close, free of work, and the handler is
 * looking at it, "Good dog" is offered: E, the pad's A, or a tap. The dog
 * answers with its whole body. Nothing in the hunt hangs on that one.
 */
export class DogPraiseSystem implements Subsystem {
  readonly id = 'dog-praise';
  private button?: HTMLButtonElement;
  private abort = new AbortController();
  private near: GeneratedDogSystem | null = null;
  private rest = 0;
  private offered = '';
  private sendIn: string | null = null;
  private words?: HTMLElement;
  private forward = new THREE.Vector3();
  private toward = new THREE.Vector3();
  private inverse = new THREE.Quaternion();
  constructor(private readonly dogs: readonly GeneratedDogSystem[], private readonly hunt: Pick<Hunt3DSystem, 'sendInOffer'>) {}

  init(ctx: Ctx): void {
    const query = new URLSearchParams(location.search);
    // Training and falconry have their own use for the key.
    if (query.has('capture') || document.body.classList.contains('training-field') || document.body.classList.contains('falconry-hunt')) return;
    const { signal } = this.abort, button = this.button = document.createElement('button');
    button.id = 'dog-praise'; button.type = 'button'; button.hidden = true; button.innerHTML = '<kbd>E</kbd><span></span>'; this.words = button.querySelector('span')!;
    button.addEventListener('click', () => { this.speak(ctx); ctx.renderer.domElement.focus(); }, { signal }); document.body.append(button);
    window.addEventListener('keydown', event => {
      if (event.code !== 'KeyE' || event.repeat || ctx.paused || !this.near && !this.sendIn || event.target instanceof HTMLElement && event.target.closest('input,select,textarea,button')) return;
      event.preventDefault(); this.speak(ctx);
    }, { signal });
  }

  private speak(ctx: Ctx): void {
    if (ctx.paused) return;
    if (this.sendIn) {
      this.sendIn = null; this.show('');
      ctx.events.dispatchEvent(new CustomEvent('hunt-action', { detail: 'flush' }));
      return;
    }
    const dog = this.near; if (!dog) return;
    const at = dog.root; dog.praise(); this.rest = AGAIN_S; this.near = null; this.show('');
    const camera = viewCamera(ctx); this.toward.set(at.x, at.y + .5, at.z).sub(camera.position).applyQuaternion(this.inverse.copy(camera.quaternion).invert());
    playDogBreath('pat', .9, { x: this.toward.x, y: this.toward.y, z: this.toward.z });
  }

  update(ctx: Ctx, dt: number): void {
    if (!this.button) return;
    this.rest = Math.max(0, this.rest - dt); this.near = null;
    this.sendIn = ctx.paused ? null : this.hunt.sendInOffer(ctx.camera.position);
    if (!ctx.paused && !this.sendIn && this.rest === 0) {
      const camera = viewCamera(ctx); camera.getWorldDirection(this.forward).setY(0).normalize(); let best = FACING;
      for (const dog of this.dogs) {
        if (!dog.canPraise(camera.position)) continue;
        const facing = this.toward.subVectors(dog.root, camera.position).setY(0).normalize().dot(this.forward);
        if (facing > best) { best = facing; this.near = dog; }
      }
    }
    const shown = huntAssists().hints || document.body.classList.contains('touch-controls-active');
    this.show(!shown ? '' : this.sendIn ? `Send ${this.sendIn} in` : this.near ? 'Good dog' : '');
  }

  private show(words: string): void {
    if (words === this.offered || !this.button) return;
    this.offered = words; this.button.hidden = !words;
    if (words) this.words!.textContent = words;
    this.button.classList.toggle('send-in', !!this.sendIn && !!words);
  }
  dispose(): void { this.abort.abort(); this.button?.remove(); this.button = undefined; }
}
