import './photoMode.css';
import * as THREE from 'three';
import type { Engine } from './engine';
import { PAD, PadReader, padPreferences, type PadLike } from './gamepad';
import { LOOKS, LOOK_IDS, type LookId } from './looks';
import { stepPadMenu } from './padMenus';
import { studyDistance } from './subsystems/lens';
import type { GunSystem } from './subsystems/gun';
import type { Hunt3DSystem } from './subsystems/hunt3d';
import { viewCamera } from './viewCamera';

/**
 * Photo mode: the hunt stops where it is and the player walks a camera round
 * it. The hunt itself never moves: this only draws from `ctx.photo`, and the
 * hunter, dog and birds are exactly where they were when it closes.
 */
/** How far the camera may go from the hunter, and how low and high. */
export const PHOTO_REACH_M = 28, PHOTO_LOW_M = .18, PHOTO_HIGH_M = 14;
/** Pictures are saved at least this wide with screen effects on. */
const PICTURE_WIDTH = 3840;
/** Frames averaged into a saved picture. */
const PICTURE_FRAMES = 32;
const FOV_NARROW = 12, FOV_WIDE = 90;

/** Keep the camera near the hunt and out of the ground. */
export function holdPhotoCamera(at: THREE.Vector3, hunter: { x: number; z: number }, groundAt: (x: number, z: number) => number): THREE.Vector3 {
  const dx = at.x - hunter.x, dz = at.z - hunter.z, out = Math.hypot(dx, dz);
  if (out > PHOTO_REACH_M) { at.x = hunter.x + dx / out * PHOTO_REACH_M; at.z = hunter.z + dz / out * PHOTO_REACH_M; }
  const ground = groundAt(at.x, at.z);
  at.y = Math.min(ground + PHOTO_HIGH_M, Math.max(ground + PHOTO_LOW_M, at.y));
  return at;
}

export function photoFileName(areaId: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `uplandin-${areaId.replace(/[^a-z0-9-]/g, '')}-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.jpg`;
}

export interface PhotoHost {
  engine: Engine;
  areaId: string;
  /** The screen-effects lens, or null on the lightweight display. */
  lens: () => { setLens(focus: number, blur: number): void } | null;
  /** Show another look while the camera is out; null puts the field's own back. */
  look: (id: LookId | null) => void;
  closed: () => void;
}

export class PhotoMode {
  private readonly camera = new THREE.PerspectiveCamera(50, 1, .05, 9000);
  private readonly pad = new PadReader();
  private readonly keys = new Set<string>();
  private abort: AbortController | null = null;
  private panel: HTMLElement | null = null;
  private raf = 0;
  private last = 0;
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private blur = 0;
  private focus = 12;
  private autoFocus = true;
  private still = 0;
  private saving = false;

  constructor(private readonly host: PhotoHost) {}
  get open(): boolean { return this.abort !== null; }

  /** The field must already be paused, with its menu put away. */
  enter(): void {
    if (this.open) return;
    const { engine } = this.host, { ctx } = engine, from = viewCamera(ctx);
    this.abort = new AbortController();
    this.camera.position.copy(from.position); this.camera.fov = Math.min(FOV_WIDE, from.fov); this.camera.aspect = ctx.camera.aspect;
    const angles = new THREE.Euler().setFromQuaternion(from.quaternion, 'YXZ');
    this.pitch = angles.x; this.yaw = angles.y; this.roll = 0; this.blur = 0; this.autoFocus = true; this.still = 0;
    ctx.photo = this.camera;
    ctx.get<GunSystem>('gun').setArrivalHidden(true);
    document.body.classList.add('photo-mode');
    this.build(this.abort.signal);
    this.place();
    // The controller that opened this may still have its button down.
    this.readPad();
    this.last = 0; this.raf = requestAnimationFrame(this.frame);
  }

  leave(): void {
    if (!this.abort) return;
    this.abort.abort(); this.abort = null;
    cancelAnimationFrame(this.raf); this.keys.clear();
    const { ctx } = this.host.engine;
    ctx.photo = null;
    ctx.get<GunSystem>('gun').setArrivalHidden(false);
    this.host.lens()?.setLens(this.focus, 0);
    this.host.look(null);
    this.panel?.remove(); this.panel = null;
    document.body.classList.remove('photo-mode', 'photo-clean');
    this.host.engine.renderOnce();
    this.host.closed();
  }

  private build(signal: AbortSignal): void {
    const canvas = this.host.engine.ctx.renderer.domElement, lens = this.host.lens() !== null;
    const panel = document.createElement('section');
    panel.id = 'photo-panel'; panel.setAttribute('aria-label', 'Photo mode');
    panel.innerHTML = `
      <div class="photo-row">
        <label>Zoom <input type="range" id="photo-zoom" min="0" max="100" step="1"></label>
        ${lens ? '<label>Blur <input type="range" id="photo-blur" min="0" max="100" step="5" value="0"></label><label>Focus <input type="range" id="photo-focus" min="0" max="100" step="1"><output id="photo-focus-at"></output></label>' : ''}
        <label>Tilt <input type="range" id="photo-tilt" min="-30" max="30" step="1" value="0"></label>
        ${lens ? `<div class="photo-looks" role="group" aria-label="Look">${LOOK_IDS.map(id => `<button type="button" data-look="${id}" aria-pressed="${id === 'crisp'}">${LOOKS[id].label}</button>`).join('')}</div>` : ''}
      </div>
      <div class="photo-row photo-actions">
        <p class="photo-hint" id="photo-hint">Drag to look · <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move · <kbd>Q</kbd><kbd>E</kbd> down and up · Scroll to zoom${lens ? ' · Click to focus' : ''}</p>
        <button type="button" id="photo-hide">Hide controls <kbd>H</kbd></button>
        <button type="button" id="photo-save" class="primary">Save picture <kbd>Enter</kbd></button>
        <button type="button" id="photo-close">Done <kbd>Esc</kbd></button>
      </div>
      <p id="photo-status" role="status"></p>`;
    document.body.append(panel); this.panel = panel;
    const input = (id: string) => panel.querySelector<HTMLInputElement>(`#${id}`);
    const on = (id: string, change: (value: number) => void) => input(id)?.addEventListener('input', event => { change(Number((event.target as HTMLInputElement).value)); this.still = 0; }, { signal });
    on('photo-zoom', value => { this.camera.fov = FOV_WIDE * (FOV_NARROW / FOV_WIDE) ** (value / 100); });
    on('photo-blur', value => { this.blur = value / 100 * .02; });
    on('photo-focus', value => { this.autoFocus = false; this.focus = .8 * 125 ** (value / 100); });
    on('photo-tilt', value => { this.roll = THREE.MathUtils.degToRad(-value); });
    for (const button of panel.querySelectorAll<HTMLButtonElement>('[data-look]')) button.addEventListener('click', () => {
      this.host.look(button.dataset.look as LookId); this.still = 0;
      for (const other of panel.querySelectorAll('[data-look]')) other.setAttribute('aria-pressed', String(other === button));
    }, { signal });
    panel.querySelector('#photo-hide')!.addEventListener('click', () => this.clean(true), { signal });
    panel.querySelector('#photo-save')!.addEventListener('click', () => void this.save(), { signal });
    panel.querySelector('#photo-close')!.addEventListener('click', () => this.leave(), { signal });

    let pointer: number | null = null, x = 0, y = 0, travelled = 0;
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointer !== null) return;
      pointer = event.pointerId; x = event.clientX; y = event.clientY; travelled = 0;
      canvas.setPointerCapture(pointer);
    }, { signal });
    canvas.addEventListener('pointermove', event => {
      if (event.pointerId !== pointer) return;
      const dx = event.clientX - x, dy = event.clientY - y;
      x = event.clientX; y = event.clientY; travelled += Math.abs(dx) + Math.abs(dy);
      // The picture follows the hand: what was grabbed stays under it.
      const perPixel = THREE.MathUtils.degToRad(this.camera.fov) / window.innerHeight;
      this.turn(dx * perPixel, dy * perPixel);
    }, { signal });
    const lift = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      pointer = null;
      if (event.type !== 'pointerup' || travelled >= 6) return;
      // A phone has no key to bring hidden controls back: a tap does.
      if (document.body.classList.contains('photo-clean')) this.clean(false); else this.focusAt(event.clientX, event.clientY);
    };
    canvas.addEventListener('pointerup', lift, { signal }); canvas.addEventListener('pointercancel', lift, { signal });
    canvas.addEventListener('wheel', event => { event.preventDefault(); this.zoom(Math.exp(event.deltaY * .0012)); }, { signal, passive: false });
    // Ahead of the field's own keys, which must not hear any of this.
    window.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const inPanel = event.target instanceof Element && !!event.target.closest('#photo-panel');
      if (event.code === 'Tab') return;
      event.stopImmediatePropagation();
      if (event.code === 'Escape') { event.preventDefault(); if (document.body.classList.contains('photo-clean')) this.clean(false); else this.leave(); return; }
      if (event.code === 'KeyH' && !event.repeat) { this.clean(!document.body.classList.contains('photo-clean')); return; }
      if (event.code === 'Enter' && !(inPanel && event.target instanceof HTMLButtonElement)) { event.preventDefault(); if (!event.repeat) void this.save(); return; }
      if (inPanel && event.code.startsWith('Arrow')) return;
      this.keys.add(event.code);
    }, { signal, capture: true });
    window.addEventListener('keyup', event => { this.keys.delete(event.code); }, { signal, capture: true });
    window.addEventListener('blur', () => this.keys.clear(), { signal });
    canvas.focus();
  }

  private clean(on: boolean): void { document.body.classList.toggle('photo-clean', on); if (!on) this.panel?.querySelector<HTMLElement>('#photo-hide')?.focus(); }
  private zoom(by: number): void { this.camera.fov = THREE.MathUtils.clamp(this.camera.fov * by, FOV_NARROW, FOV_WIDE); this.still = 0; }
  private turn(yaw: number, pitch: number): void {
    this.yaw += yaw; this.pitch = THREE.MathUtils.clamp(this.pitch + pitch, -1.5, 1.5); this.still = 0;
  }
  private groundAt = (x: number, z: number) => this.host.engine.ctx.get<{ id: string; init(): void; heightAt(x: number, z: number): number }>('terrain').heightAt(x, z);
  private dogAt() {
    const at = this.host.engine.ctx.get<Hunt3DSystem>('hunt3d').dogRenderWorld(1, { x: 0, z: 0 });
    return { x: at.x, y: this.groundAt(at.x, at.z) + .4, z: at.z };
  }

  /** Focus on what was clicked: the dog if it is there, else the ground along that line. */
  private focusAt(x: number, y: number): void {
    const ray = new THREE.Vector3(x / window.innerWidth * 2 - 1, 1 - y / window.innerHeight * 2, .5).unproject(this.camera).sub(this.camera.position).normalize();
    const eye = this.camera.position, dog = this.dogAt(), toDog = new THREE.Vector3(dog.x, dog.y, dog.z).sub(eye), distance = toDog.length();
    let found = 100;
    if (toDog.angleTo(ray) < Math.atan(.6 / Math.max(.7, distance))) found = distance;
    else for (let t = .5; t < 100; t *= 1.03) if (eye.y + ray.y * t <= this.groundAt(eye.x + ray.x * t, eye.z + ray.z * t)) { found = t; break; }
    // Depth is measured straight ahead, not along the slant to the corner.
    this.focus = Math.max(.8, found * ray.dot(this.camera.getWorldDirection(new THREE.Vector3())));
    this.autoFocus = false; this.still = 0;
  }

  private place(): void {
    const { ctx } = this.host.engine, eye = ctx.camera.position;
    holdPhotoCamera(this.camera.position, eye, this.groundAt);
    this.camera.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ');
    this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld();
    if (this.autoFocus) {
      const look = this.camera.getWorldDirection(new THREE.Vector3());
      this.focus = studyDistance(this.camera.position, look, this.dogAt(), this.groundAt(this.camera.position.x, this.camera.position.z));
    }
    this.host.lens()?.setLens(this.focus, this.blur);
    const set = (id: string, value: number) => { const range = this.panel?.querySelector<HTMLInputElement>(id); if (range && document.activeElement !== range) range.value = String(Math.round(value)); };
    set('#photo-zoom', Math.log(this.camera.fov / FOV_WIDE) / Math.log(FOV_NARROW / FOV_WIDE) * 100);
    set('#photo-focus', Math.log(this.focus / .8) / Math.log(125) * 100);
    const at = this.panel?.querySelector('#photo-focus-at');
    if (at) at.textContent = `${this.focus < 10 ? this.focus.toFixed(1) : Math.round(this.focus)} m`;
  }

  private readPad(): boolean {
    let pads: ArrayLike<PadLike | null> = [];
    try { pads = (navigator.getGamepads?.() ?? []) as unknown as PadLike[]; } catch { /* no controller access */ }
    return this.pad.read(pads);
  }

  private frame = (now: number): void => {
    if (!this.open) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = this.last ? Math.min(.1, (now - this.last) / 1000) : 0; this.last = now;
    if (this.saving) return;
    const pad = this.pad; this.readPad();
    const has = (code: string) => this.keys.has(code) ? 1 : 0;
    // LB brings the stick to the panel; without it the sticks fly the camera.
    const panelled = pad.isHeld(PAD.LB) && !!this.panel;
    if (panelled) stepPadMenu(this.panel!, pad, dt);
    const walk = panelled ? { x: 0, y: 0 } : pad.left(1.5), look = panelled ? { x: 0, y: 0 } : pad.right(1.8);
    const ahead = has('KeyW') + has('ArrowUp') - has('KeyS') - has('ArrowDown') - walk.y, aside = has('KeyD') + has('ArrowRight') - has('KeyA') - has('ArrowLeft') + walk.x;
    const rise = has('KeyE') - has('KeyQ') + (panelled ? 0 : pad.trigger(PAD.RT) - pad.trigger(PAD.LT));
    if (look.x || look.y) {
      const preferences = padPreferences(), rate = 1.6 * preferences.look * this.camera.fov / 60 * dt;
      this.turn(-look.x * rate, -look.y * rate * .8 * (preferences.invertY ? -1 : 1));
    }
    if (Math.abs(ahead) + Math.abs(aside) + Math.abs(rise) > .02) {
      const speed = (has('ShiftLeft') || has('ShiftRight') || pad.isHeld(PAD.L3) ? 7 : 2.2) * dt, sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
      this.camera.position.x += (-sin * ahead + cos * aside) * speed; this.camera.position.z += (-cos * ahead - sin * aside) * speed;
      this.camera.position.y += rise * speed; this.still = 0;
    }
    if (!panelled) {
      if (pad.isHeld(PAD.UP)) this.zoom(Math.exp(-dt)); if (pad.isHeld(PAD.DOWN)) this.zoom(Math.exp(dt));
      if (pad.isHeld(PAD.RIGHT) || pad.isHeld(PAD.LEFT)) { this.blur = THREE.MathUtils.clamp(this.blur + (pad.isHeld(PAD.RIGHT) ? 1 : -1) * .012 * dt, 0, .02); this.still = 0; }
      if (pad.pressed(PAD.A)) { this.focusAt(window.innerWidth / 2, window.innerHeight / 2); }
      if (pad.pressed(PAD.X)) { void this.save(); return; }
      if (pad.pressed(PAD.Y)) this.clean(!document.body.classList.contains('photo-clean'));
      if (pad.pressed(PAD.B) || pad.pressed(PAD.START)) { this.leave(); return; }
    }
    // A camera held still gathers frames until the picture is clean, then rests.
    if (this.still > 40) return;
    this.still++;
    this.place();
    this.host.engine.renderOnce();
  };

  private async save(): Promise<void> {
    if (this.saving || !this.open) return;
    const status = this.panel!.querySelector('#photo-status')!;
    this.saving = true; status.textContent = 'Developing…';
    // Let the word paint before the picture holds the page.
    await new Promise(done => setTimeout(done, 40));
    try {
      const blob = this.open ? await this.host.engine.picture(this.host.lens() ? PICTURE_WIDTH : 0, PICTURE_FRAMES) : null;
      if (!blob) throw new Error('empty picture');
      const link = document.createElement('a'), url = URL.createObjectURL(blob);
      link.href = url; link.download = photoFileName(this.host.areaId, new Date());
      document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
      status.textContent = 'Picture saved to your downloads.';
    } catch { status.textContent = 'The picture could not be saved. Try again.'; } finally { this.saving = false; this.still = 0; }
  }
}
