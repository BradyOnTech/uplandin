import './cameraComfort.css';
import {
  CAMERA_COMFORT_EVENT, MOUSE_INVERT_KEY, MOUSE_LOOK_DEFAULT, MOUSE_LOOK_KEY, MOTION_KEY, WALKING_FOV_DEGREES,
  WALKING_FOV_KEY, effectiveReducedMotion, normalizeMotionPreference, normalizeMouseInvert, normalizeMouseLook,
  normalizeWalkingFov, serializeMouseLook, type MotionPreference, type WalkingFovMode,
} from '../game/cameraComfort';
import { mobileShotFov } from './inputMode';
import { lookCloserFov } from './lookCloser';

export * from '../game/cameraComfort';

/*
 * Camera comfort: walking-FOV trial, independent mouse look, vertical invert
 * and the effective reduced-motion preference. One record per phone/desktop
 * profile; each explicit choice applies this visit even when storage is
 * blocked, and persists when storage is available. Changed values broadcast
 * through CAMERA_COMFORT_EVENT so player and gun optics update immediately.
 */

function stored(key: string): string | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(key); } catch { return null; }
}
function store(key: string, value: string): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, value); } catch { /* optional preference */ }
}

let visitWalkingFov: WalkingFovMode | undefined;
let visitMouseLook: number | undefined;
let visitInvert: boolean | undefined;
let visitMotion: MotionPreference | undefined;

export function walkingFovPreference(): WalkingFovMode {
  return visitWalkingFov ?? normalizeWalkingFov(stored(WALKING_FOV_KEY)) ?? 'wide';
}
export function saveWalkingFovPreference(value: WalkingFovMode): void {
  const valid = normalizeWalkingFov(value) ?? 'wide';
  visitWalkingFov = valid;
  store(WALKING_FOV_KEY, valid);
}
export function mouseLookSensitivity(): number {
  return visitMouseLook ?? normalizeMouseLook(stored(MOUSE_LOOK_KEY)) ?? MOUSE_LOOK_DEFAULT;
}
export function saveMouseLookSensitivity(value: number): void {
  const valid = normalizeMouseLook(value) ?? MOUSE_LOOK_DEFAULT;
  visitMouseLook = valid;
  store(MOUSE_LOOK_KEY, serializeMouseLook(valid));
}
export function invertMouseLook(): boolean {
  return visitInvert ?? normalizeMouseInvert(stored(MOUSE_INVERT_KEY)) === 'on';
}
export function saveInvertMouseLook(invert: boolean): void {
  visitInvert = !!invert;
  store(MOUSE_INVERT_KEY, invert ? 'on' : 'off');
}
export function motionPreference(): MotionPreference {
  return visitMotion ?? normalizeMotionPreference(stored(MOTION_KEY)) ?? 'system';
}
export function saveMotionPreference(value: MotionPreference): void {
  const valid = normalizeMotionPreference(value) ?? 'system';
  visitMotion = valid;
  store(MOTION_KEY, valid);
}

function mediaQuery(query: string): MediaQueryList | null {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') return window.matchMedia(query);
    if (typeof matchMedia === 'function') return matchMedia(query);
  } catch { /* no media-query support */ }
  return null;
}
export function systemPrefersReducedMotion(): boolean {
  try { return !!mediaQuery('(prefers-reduced-motion: reduce)')?.matches; } catch { return false; }
}
/** Effective for this visit: explicit user choice, else current device preference. */
export function reducedMotionActive(): boolean {
  return effectiveReducedMotion(motionPreference(), systemPrefersReducedMotion());
}

/** Subscribe to UI preference changes and live device reduced-motion changes. */
export function onCameraComfortChange(listener: () => void): () => void {
  const target = typeof window !== 'undefined' ? window as unknown as EventTarget : null;
  target?.addEventListener?.(CAMERA_COMFORT_EVENT, listener);
  const query = mediaQuery('(prefers-reduced-motion: reduce)');
  query?.addEventListener?.('change', listener);
  return () => {
    target?.removeEventListener?.(CAMERA_COMFORT_EVENT, listener);
    query?.removeEventListener?.('change', listener);
  };
}

/** Attribute on <html> carrying the effective state for CSS; absent before init. */
export const MOTION_ROOT_ATTRIBUTE = 'data-reduced-motion';
let motionRootClaims = 0;
let stopMotionRoot: (() => void) | null = null;

function paintMotionRoot(): void {
  try {
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    if (!root) return;
    root.setAttribute(MOTION_ROOT_ATTRIBUTE, reducedMotionActive() ? 'reduce' : 'full');
  } catch { /* optional DOM mirror */ }
}

/**
 * Mirror the effective preference on the document root so CSS animations and
 * transitions follow explicit choices (and live device changes) beyond the
 * original media-query fallback. One shared subscription per document;
 * repeated binds are reference-counted so loaded 3D screens cannot duplicate it.
 */
export function bindReducedMotionRoot(): () => void {
  if (typeof document === 'undefined' || !document.documentElement) return () => {};
  motionRootClaims++;
  if (motionRootClaims === 1) {
    paintMotionRoot();
    stopMotionRoot = onCameraComfortChange(paintMotionRoot);
  } else {
    paintMotionRoot();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    motionRootClaims = Math.max(0, motionRootClaims - 1);
    if (motionRootClaims === 0) {
      stopMotionRoot?.(); stopMotionRoot = null;
      try { document.documentElement?.removeAttribute(MOTION_ROOT_ATTRIBUTE); } catch { /* optional DOM mirror */ }
    }
  };
}

function announceComfortChange(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(CAMERA_COMFORT_EVENT));
    }
  } catch { /* optional live notification */ }
}

/* ------------------------------ walking optics ----------------------------- */

/**
 * Sight FOV while walking or mounting. The walking FOV only sets the mount-0
 * view; at mount 1 the result is exactly mobileShotFov(1, closer, aspect)
 * (58° on regular screens, aspect-capped on short landscape phones, 70° for
 * Wide), independent of the walking trial. Wide (70°) reproduces the shipped
 * formula exactly; the optional trial starts at 63°.
 */
export function fieldSightFov(mount: number, closer: boolean, aspect = 16 / 9, mode: WalkingFovMode = 'wide'): number {
  const t = Math.min(1, Math.max(0, Number.isFinite(mount) ? mount : 0));
  const base = WALKING_FOV_DEGREES[normalizeWalkingFov(mode) ?? 'wide'];
  const mounted = mobileShotFov(1, closer, aspect);
  return base + (mounted - base) * t;
}

/** Full field FOV: walking/mounted sight picture plus the manual 30° Look Closer. */
export function cameraFieldFov(mount: number, closer: boolean, aspect: number, mode: WalkingFovMode, look: number): number {
  const t = Math.min(1, Math.max(0, Number.isFinite(mount) ? mount : 0));
  return lookCloserFov(fieldSightFov(t, closer, aspect, mode), look, t);
}

/** ~136 ms to 95%: no single-frame zoom snap, still practical for aiming. */
export const FIELD_ZOOM_SMOOTH_RATE = 22;

/** Smooth FOV transitions only — used when reduced motion is active. */
export function smoothFieldFov(current: number, target: number, dt: number, rate = FIELD_ZOOM_SMOOTH_RATE): number {
  if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(current) || !Number.isFinite(target)) return current;
  const next = target + (current - target) * Math.exp(-Math.max(1, rate) * dt);
  return Math.abs(next - target) < .01 ? target : next;
}

/* --------------------------------- settings UI ----------------------------- */

export interface CameraComfortOptions {
  id?: string;
  showWalkingFov?: boolean;
  signal?: AbortSignal;
}
export interface CameraComfortMount {
  readonly root: HTMLElement;
  sync(): void;
  dispose(): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

/**
 * Compact Settings cluster on the real Pause/Settings surface. Mounted into
 * the existing #field-settings paper before enhanceMenuSelects runs, so its
 * selects use the game's own select dialog and pager with no extra screen.
 */
export function mountCameraComfort(options: CameraComfortOptions = {}): CameraComfortMount {
  const id = options.id ?? 'camera-comfort';
  const showWalkingFov = options.showWalkingFov !== false;
  const root = el('section', 'camera-comfort');
  root.id = id;
  root.dataset.cameraComfort = 'v1';
  const headingId = `${id}-heading`;
  root.setAttribute('aria-labelledby', headingId);
  const heading = el('h3', 'camera-comfort-heading', 'Camera comfort'); heading.id = headingId;
  const rows = el('div', 'camera-comfort-rows');
  root.append(heading, rows);

  // On a short touch screen the paged settings body scrolls internally; the
  // shared select picker returns focus to its trigger and can jump that pane
  // to the top. Remember where the player was before opening it and restore.
  let pickerScroll = 0;
  const rememberScroll = () => {
    const pane = root.closest<HTMLElement>('#field-settings');
    if (pane) pickerScroll = pane.scrollTop;
  };
  const restoreScroll = () => {
    const pane = root.closest<HTMLElement>('#field-settings');
    if (!pane) return;
    const set = () => { if (pane.isConnected) pane.scrollTop = pickerScroll; };
    set();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(set);
    // Modal close restores focus to the trigger on the following task; put
    // the scrolled pane back afterwards so the cluster stays under the thumb.
    if (typeof setTimeout === 'function') { setTimeout(set, 0); setTimeout(set, 80); }
  };
  root.addEventListener('pointerdown', rememberScroll, { capture: true, signal: options.signal });
  root.addEventListener('keydown', rememberScroll, { capture: true, signal: options.signal });

  let walking: HTMLSelectElement | null = null;
  const grid = el('div', 'camera-comfort-grid');
  if (showWalkingFov) {
    const field = el('label', 'camera-comfort-field');
    field.htmlFor = `${id}-walking-fov`;
    field.append(el('span', '', 'Walking'));
    walking = el('select');
    walking.id = `${id}-walking-fov`;
    walking.setAttribute('aria-label', 'Walking field of view');
    walking.setAttribute('aria-describedby', `${id}-fov-help`);
    for (const [value, label] of [['wide', 'Wide · 70° (standard)'], ['trial', 'Trial · 63° (optional)']] as const) {
      const option = el('option', '', label); option.value = value; walking.append(option);
    }
    field.append(walking); grid.append(field);
    walking.addEventListener('change', () => {
      saveWalkingFovPreference(normalizeWalkingFov(walking!.value) ?? 'wide');
      announceComfortChange();
      restoreScroll();
    }, { signal: options.signal });
  }

  const slider = el('div', 'camera-comfort-slider');
  const lookLabel = el('label', '', 'Mouse look'); lookLabel.htmlFor = `${id}-mouse-look`;
  const look = el('input') as HTMLInputElement, output = el('output', 'camera-comfort-value');
  look.type = 'range'; look.id = `${id}-mouse-look`; look.min = '0.5'; look.max = '2'; look.step = '0.1';
  look.setAttribute('aria-label', 'Mouse look speed');
  output.setAttribute('for', look.id);
  slider.append(lookLabel, look, output); grid.append(slider);
  if (!showWalkingFov) grid.classList.add('single');
  rows.append(grid);

  if (walking) {
    const help = el('p', 'camera-comfort-help',
      'Walking only: 63° trial. Aimed sights and Look Closer keep their own views.');
    help.id = `${id}-fov-help`;
    rows.append(help);
  }

  const toggles = el('div', 'camera-comfort-toggles');
  const invertWrap = el('label', 'camera-comfort-check');
  const invert = el('input') as HTMLInputElement;
  invert.type = 'checkbox'; invert.id = `${id}-invert`;
  invertWrap.htmlFor = invert.id;
  invertWrap.append(invert, el('span', '', 'Invert mouse Y'));
  const reducedWrap = el('label', 'camera-comfort-check');
  const reduced = el('input') as HTMLInputElement;
  reduced.type = 'checkbox'; reduced.id = `${id}-reduced`;
  reduced.title = 'Limits walking bob, flinch and abrupt zoom changes. Follows your device setting until changed.';
  reduced.setAttribute('aria-label', 'Reduce motion: limits walking bob, flinch and abrupt zoom changes');
  reducedWrap.htmlFor = reduced.id;
  reducedWrap.append(reduced, el('span', '', 'Reduce motion'));
  // Compact link back to the device query; only shown after an explicit
  // On/Off choice, so the default state adds no controls or height.
  const motionWrap = el('span', 'camera-comfort-motion');
  const deviceMotion = el('button', 'camera-comfort-device', 'Use device setting') as HTMLButtonElement;
  deviceMotion.type = 'button';
  deviceMotion.id = `${id}-device-motion`;
  deviceMotion.setAttribute('aria-label', 'Use device setting for Reduce motion');
  deviceMotion.title = 'Follow this device’s reduce-motion setting again';
  motionWrap.append(reducedWrap, deviceMotion);
  toggles.append(invertWrap, motionWrap); rows.append(toggles);

  const paintLook = () => {
    const value = Number(look.value);
    const text = `${value.toFixed(1)}×`;
    output.textContent = text;
    look.setAttribute('aria-valuetext', `${value.toFixed(1)} times`);
    look.style.setProperty('--look-fill', `${((value - .5) / 1.5) * 100}%`);
  };
  const paintMotion = () => {
    const pref = motionPreference();
    reduced.checked = reducedMotionActive();
    reduced.dataset.preference = pref;
    deviceMotion.hidden = pref === 'system';
    deviceMotion.disabled = pref === 'system';
  };
  look.addEventListener('input', () => {
    saveMouseLookSensitivity(Number(look.value));
    paintLook();
    announceComfortChange();
  }, { signal: options.signal });
  invert.addEventListener('change', () => {
    saveInvertMouseLook(invert.checked);
    announceComfortChange();
  }, { signal: options.signal });
  reduced.addEventListener('change', () => {
    saveMotionPreference(reduced.checked ? 'reduce' : 'full');
    paintMotion();
    announceComfortChange();
  }, { signal: options.signal });
  deviceMotion.addEventListener('click', () => {
    saveMotionPreference('system');
    paintMotion();
    announceComfortChange();
  }, { signal: options.signal });

  const sync = () => {
    if (walking) walking.value = walkingFovPreference();
    look.value = String(mouseLookSensitivity());
    paintLook();
    invert.checked = invertMouseLook();
    paintMotion();
  };
  sync();
  // Keep "Match device" live when the user has not made an explicit choice.
  const stop = onCameraComfortChange(sync);
  const abort = () => { stop(); };
  options.signal?.addEventListener('abort', abort, { once: true });
  return {
    root, sync,
    dispose() { options.signal?.removeEventListener('abort', abort); stop(); root.remove(); },
  };
}
