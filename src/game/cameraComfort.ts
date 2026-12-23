/**
 * Engine-independent camera comfort preferences. The field/player read these
 * through the presentation module; save transfer carries the same fixed keys
 * with strict validation. No DOM, storage or Three.js here.
 */

export const WALKING_FOV_KEY = 'uplandin.3d.walking-fov';
export const MOUSE_LOOK_KEY = 'uplandin.3d.mouse.look';
export const MOUSE_INVERT_KEY = 'uplandin.3d.mouse.invert';
export const MOTION_KEY = 'uplandin.3d.motion';
export const CAMERA_COMFORT_EVENT = 'uplandin:camera-comfort-change';

export type WalkingFovMode = 'wide' | 'trial';
export type MotionPreference = 'system' | 'reduce' | 'full';

/** Default stays the shipped 70°; 63° is an explicit, reversible walking trial. */
export const WALKING_FOV_DEGREES: Readonly<Record<WalkingFovMode, number>> = Object.freeze({ wide: 70, trial: 63 });
export const MOUSE_LOOK_MIN = .5;
export const MOUSE_LOOK_MAX = 2;
export const MOUSE_LOOK_DEFAULT = 1;

export const CAMERA_COMFORT_KEYS: readonly string[] = Object.freeze([
  WALKING_FOV_KEY, MOUSE_LOOK_KEY, MOUSE_INVERT_KEY, MOTION_KEY,
]);

export function normalizeWalkingFov(raw: unknown): WalkingFovMode | null {
  return raw === 'wide' || raw === 'trial' ? raw : null;
}

export function normalizeMotionPreference(raw: unknown): MotionPreference | null {
  return raw === 'system' || raw === 'reduce' || raw === 'full' ? raw : null;
}

/** UI step is 0.1×; storage accepts any finite value in range and canonicalizes. */
export function normalizeMouseLook(raw: unknown): number | null {
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(value) || value < MOUSE_LOOK_MIN || value > MOUSE_LOOK_MAX) return null;
  return Math.round(value * 10) / 10;
}

export function serializeMouseLook(value: number): string {
  return String(normalizeMouseLook(value) ?? MOUSE_LOOK_DEFAULT);
}

export function normalizeMouseInvert(raw: unknown): 'on' | 'off' | null {
  return raw === 'on' || raw === 'off' ? raw : null;
}

/** Strict transfer form used by save export/import; unknown or malformed data is omitted. */
export function normalizeCameraComfortSetting(key: string, raw: string): string | null {
  if (key === WALKING_FOV_KEY) return normalizeWalkingFov(raw);
  if (key === MOUSE_LOOK_KEY) {
    const value = normalizeMouseLook(raw);
    return value === null ? null : serializeMouseLook(value);
  }
  if (key === MOUSE_INVERT_KEY) return normalizeMouseInvert(raw);
  if (key === MOTION_KEY) return normalizeMotionPreference(raw);
  return null;
}

/** `system` follows the device; explicit On/Off win until changed. */
export function effectiveReducedMotion(preference: MotionPreference, systemReduced: boolean): boolean {
  return preference === 'reduce' ? true : preference === 'full' ? false : !!systemReduced;
}
