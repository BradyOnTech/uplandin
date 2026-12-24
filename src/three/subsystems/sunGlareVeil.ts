import * as THREE from 'three';
import type { Ctx, Subsystem } from '../engine';
import { fieldTimeOfDay, type TimeOfDay } from '../palette';
import { weatherLook } from '../fieldConditions';
import type { Condition } from '../../game/conditions';
import { glareStrength, sunDirection, weatherGlareScale, type Dir3 } from '../sunGlare';
import { viewCamera } from '../viewCamera';

/**
 * The low sun's glare as a screen veil: a hot bloom around the sun's screen
 * position plus a wash that flattens contrast across the view. It sits over
 * the canvas and under the HUD, so both quality tiers see exactly the same
 * glare. The gun reads strength() to tell a miss into the sun apart.
 */
export class SunGlareSystem implements Subsystem {
  readonly id = 'sun-glare';
  private veil: HTMLDivElement | null = null;
  private sun: Dir3 = { x: 0, y: 1, z: 0 };
  private elevation = 90;
  private weatherScale = 1;
  private current = 0;
  private readonly forward = new THREE.Vector3();
  private readonly screen = new THREE.Vector3();
  private abort = new AbortController();

  constructor(private readonly areaId: string, private readonly enabled = true) {}

  init(ctx: Ctx): void {
    if (!this.enabled || typeof document === 'undefined') return;
    const veil = document.createElement('div');
    veil.id = 'sun-glare';
    veil.setAttribute('aria-hidden', 'true');
    veil.hidden = true;
    ctx.renderer.domElement.after(veil);
    this.veil = veil;
    this.apply(ctx, ctx.timeOfDay);
    ctx.events.addEventListener('tod', event => this.apply(ctx, (event as CustomEvent<TimeOfDay>).detail), { signal: this.abort.signal });
  }

  /** Current glare, 0–1, for the view the player is looking along. */
  strength(): number {
    return this.current;
  }

  update(ctx: Ctx): void {
    if (!this.veil) return;
    viewCamera(ctx).getWorldDirection(this.forward);
    const glare = glareStrength(this.forward, this.sun, this.elevation) * this.weatherScale;
    this.current = glare;
    if (glare < 0.01) {
      this.veil.hidden = true;
      return;
    }
    this.screen.set(this.sun.x, this.sun.y, this.sun.z).multiplyScalar(500).add(viewCamera(ctx).position).project(viewCamera(ctx));
    const style = this.veil.style;
    style.setProperty('--glare-x', `${((this.screen.x + 1) * 50).toFixed(1)}%`);
    style.setProperty('--glare-y', `${((1 - this.screen.y) * 50).toFixed(1)}%`);
    style.opacity = glare.toFixed(3);
    this.veil.hidden = false;
  }

  dispose(): void {
    this.abort.abort();
    this.veil?.remove();
    this.veil = null;
  }

  private apply(ctx: Ctx, tod: TimeOfDay): void {
    const spec = fieldTimeOfDay(this.areaId, tod);
    // The dome hides the sun under the hunt's deck; the DOM veil and the
    // gun's into-sun read follow the same day, not the raw palette hour.
    let condition: Condition = 'mild';
    try {
      const hunt = ctx.get('hunt3d') as unknown as { condition?(): Condition };
      if (typeof hunt?.condition === 'function') condition = hunt.condition();
    } catch { /* standalone/tool context: clear day */ }
    this.weatherScale = weatherGlareScale(weatherLook(condition).overcast);
    this.sun = sunDirection(spec.sunElevation, spec.sunAzimuth);
    this.elevation = spec.sunElevation;
    const glow = new THREE.Color(spec.sunGlow);
    this.veil?.style.setProperty('--glare-rgb', `${Math.round(glow.r * 255)} ${Math.round(glow.g * 255)} ${Math.round(glow.b * 255)}`);
  }
}
