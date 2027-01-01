import type { TimeOfDay } from './palette';

/**
 * Where the menus stand. Every menu is set in a real corner of one of the
 * grounds: a picture taken in the game (tools3d/render-menu-scenes.mjs), with
 * the live dog drawn over it through the same lens from the same place, so
 * its feet meet the ground. The tool and the menus both read this.
 */
export interface MenuShot {
  /** The dog's spot in the ground (m). */
  x: number; z: number;
  /** Bearing from the dog to the camera (radians). */
  from: number;
  /** How far the camera stands off, how high, the height it looks at, and its lens. */
  r: number; h: number; up: number; fov: number;
  /** Where the dog stands across the picture, -1 left to 1 right. */
  shift: number;
  /** How the ground rises at the dog's feet, per metre east and south. */
  slope: readonly [number, number];
}
export type MenuLight = 'dawn' | 'morning' | 'evening';
export const MENU_LIGHTS: readonly MenuLight[] = ['dawn', 'morning', 'evening'];
/** Pictures are this shape; the camera's height always fills the picture's. */
export const SCENE_WIDTH = 1920, SCENE_HEIGHT = 1080;

const LENS = { r: 3.5, h: .62, up: .66, fov: 36, shift: .36 };
export const GROUND_SHOTS: Record<string, MenuShot> = {
  'quail-fields': { x: -34.08, z: .86, from: -.96, slope: [.002, -.065], ...LENS },
  'pheasant-coverts': { x: -32.5, z: -22.5, from: .785, slope: [-.008, .05], ...LENS },
  'sharptail-prairie': { x: -92.2, z: -.7, from: .42, slope: [-.037, -.137], ...LENS },
  'chukar-ridge': { x: 325.7, z: 28.1, from: .6, slope: [.027, -.085], ...LENS },
};
export const TITLE_SHOT: MenuShot & { area: string; tod: TimeOfDay } = {
  area: 'sharptail-prairie', tod: 'lastlight', x: -92.2, z: -.7, from: .12, r: 3.7, h: .58, up: .86, fov: 38, shift: .42, slope: [-.037, -.137],
};

/** Grounds without a picture of their own stand in for the nearest in kind. */
const KIN: Record<string, string> = {
  'grouse-woods': 'pheasant-coverts', 'woodcock-bottoms': 'pheasant-coverts', 'timberline-parks': 'pheasant-coverts',
  'hun-benches': 'sharptail-prairie', 'valley-oaks': 'quail-fields', 'desert-washes': 'chukar-ridge', 'mearns-canyons': 'chukar-ridge',
};
export const sceneArea = (area: string): string => GROUND_SHOTS[area] ? area : KIN[area] ?? 'quail-fields';
/** The picture nearest an hour of the day. */
export const sceneLight = (tod: string | null): MenuLight => tod === 'dawn' ? 'dawn' : tod === 'evening' || tod === 'lastlight' ? 'evening' : 'morning';

/** The camera of a shot: its place and what it looks at, relative to the dog's feet. */
export function shotCamera(shot: MenuShot): { at: [number, number, number]; toward: [number, number, number] } {
  const across = shot.shift * Math.tan(shot.fov * Math.PI / 360) * (SCENE_WIDTH / SCENE_HEIGHT) * shot.r;
  const c = Math.cos(shot.from), s = Math.sin(shot.from);
  return { at: [c * shot.r - s * across, shot.h, s * shot.r + c * across], toward: [-s * across, shot.up, c * across] };
}
