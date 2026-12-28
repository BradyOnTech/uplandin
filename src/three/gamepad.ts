/**
 * A controller's sticks and buttons, read into plain numbers. Nothing here
 * knows about the hunt: fieldPad.ts gives the buttons their field meaning and
 * padMenus.ts walks the menus with them. Everything uses the browser's
 * "standard" layout, so Xbox, PlayStation and Steam controllers agree.
 */
export const PAD = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11,
  UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15,
} as const;
export type PadButton = (typeof PAD)[keyof typeof PAD];

/** Sticks rest a little off centre, and never quite reach the corners. */
const DEAD = .14, FULL = .94;
/** A trigger counts as pulled here, and as let go below the second value. */
const PULL = .4, LET_GO = .25;

/** Push past the dead zone as 0..1 in the pushed direction; `curve` above 1
 * gives a fine centre for swinging and a quick edge for turning. */
export function stickResponse(x: number, y: number, curve = 1): { x: number; y: number } {
  const push = Math.hypot(x, y);
  if (!Number.isFinite(push) || push <= DEAD) return { x: 0, y: 0 };
  const amount = Math.min(1, (push - DEAD) / (FULL - DEAD)) ** curve;
  return { x: x / push * amount, y: y / push * amount };
}

export interface PadLike {
  readonly connected?: boolean;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  readonly vibrationActuator?: unknown;
}

/** One controller's state from frame to frame: what is held and what has
 * just been pressed or let go. */
export class PadReader {
  private held = new Set<number>();
  private down = new Set<number>();
  private up = new Set<number>();
  private pad: PadLike | null = null;

  /** Read this frame. True when the player touched the controller. */
  read(pads: ArrayLike<PadLike | null> | null | undefined): boolean {
    this.down.clear(); this.up.clear();
    let pad: PadLike | null = null, touched = false;
    for (let i = 0; i < (pads?.length ?? 0); i++) {
      const candidate = pads![i];
      if (!candidate || candidate.connected === false) continue;
      const busy = candidate.buttons.some(b => b.pressed || b.value > PULL)
        || Math.hypot(candidate.axes[0] ?? 0, candidate.axes[1] ?? 0) > .3 || Math.hypot(candidate.axes[2] ?? 0, candidate.axes[3] ?? 0) > .3;
      // With two plugged in, the one in the player's hands wins.
      if (!pad || (busy && !touched)) pad = candidate;
      touched ||= busy;
    }
    if (pad !== this.pad && this.pad && pad === null) for (const button of this.held) this.up.add(button);
    this.pad = pad;
    const next = new Set<number>();
    pad?.buttons.forEach((button, i) => {
      const was = this.held.has(i), amount = Math.max(button.value, button.pressed && i !== PAD.LT && i !== PAD.RT ? 1 : 0);
      const on = amount > (was ? LET_GO : PULL);
      if (on) { next.add(i); if (!was) this.down.add(i); } else if (was) this.up.add(i);
    });
    this.held = next;
    return touched;
  }
  get connected(): boolean { return this.pad !== null; }
  isHeld(button: PadButton): boolean { return this.held.has(button); }
  pressed(button: PadButton): boolean { return this.down.has(button); }
  released(button: PadButton): boolean { return this.up.has(button); }
  trigger(button: PadButton): number { return this.pad?.buttons[button]?.value ?? 0; }
  left(curve = 1) { return stickResponse(this.pad?.axes[0] ?? 0, this.pad?.axes[1] ?? 0, curve); }
  right(curve = 1) { return stickResponse(this.pad?.axes[2] ?? 0, this.pad?.axes[3] ?? 0, curve); }
  /** A short shake. Silent on controllers and browsers without a motor. */
  rumble(strong: number, weak: number, ms: number): void {
    const motor = this.pad?.vibrationActuator as { playEffect?(kind: string, options: object): Promise<unknown> } | undefined;
    try { void motor?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak })?.catch(() => undefined); } catch { /* no motor */ }
  }
}

/** The field shows controller words and leaves the mouse alone while a
 * controller is in use; the first mouse or key puts everything back. */
let inUse = false;
export function padInUse(): boolean { return inUse; }
export function setPadInUse(on: boolean): void {
  if (inUse === on) return;
  inUse = on;
  if (typeof document !== 'undefined') document.body?.classList.toggle('pad-active', on);
}

export interface PadPreferences { look: number; invertY: boolean; rumble: boolean }
const KEY = 'uplandin.3d.pad.v1';
export function parsePadPreferences(raw: string | null): PadPreferences {
  let saved: Partial<PadPreferences> = {};
  try { saved = (raw && JSON.parse(raw)) || {}; } catch { /* start fresh */ }
  const look = Number(saved.look);
  return { look: look >= .5 && look <= 2 ? look : 1, invertY: saved.invertY === true, rumble: saved.rumble !== false };
}
export function padPreferences(): PadPreferences {
  try { return parsePadPreferences(localStorage.getItem(KEY)); } catch { return parsePadPreferences(null); }
}
export function savePadPreferences(value: PadPreferences): void {
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* Storage is optional. */ }
}

/** Run `step` every frame while any controller is connected; nothing at all
 * runs for players without one. */
export function whilePadConnected(step: (reader: PadReader, dt: number) => void, signal?: AbortSignal): PadReader {
  const reader = new PadReader();
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return reader;
  let raf = 0, last = 0;
  const frame = (now: number) => {
    raf = 0;
    const dt = last ? Math.min(.1, (now - last) / 1000) : 0; last = now;
    let pads: (Gamepad | null)[] = [];
    try { pads = navigator.getGamepads(); } catch { return; }
    if (reader.read(pads as unknown as PadLike[])) setPadInUse(true);
    step(reader, dt);
    if (reader.connected) start(); else { last = 0; setPadInUse(false); }
  };
  const start = () => { if (!raf && !signal?.aborted) raf = requestAnimationFrame(frame); };
  window.addEventListener('gamepadconnected', start, { signal });
  const byHand = (event: Event) => { if (event.isTrusted) setPadInUse(false); };
  for (const name of ['mousedown', 'keydown', 'touchstart']) window.addEventListener(name, byHand, { signal, capture: true, passive: true });
  signal?.addEventListener('abort', () => { cancelAnimationFrame(raf); raf = 0; setPadInUse(false); }, { once: true });
  start();
  return reader;
}
