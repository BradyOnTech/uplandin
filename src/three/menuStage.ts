import './menuStage.css';
import { GROUND_SHOTS, SCENE_HEIGHT, SCENE_WIDTH, TITLE_SHOT, sceneArea, shotCamera, type MenuLight, type MenuShot } from './menuScenes';
import type { MenuDogLook, MenuDogPose, MenuDogs } from './menuDog';
import type { Quality } from './engine';
import type { TimeOfDay } from './palette';
import { matchedQuality } from './graphicsChip';
import { reducedMotionActive } from './cameraComfort';

/**
 * The place a menu stands in: a picture of one of the grounds with the live
 * dog in it, and the grass in front of the dog drawn over its paws. The
 * stylesheet says where in the window the dog should stand and how near the
 * view comes (--dog-x, --dog-y, --dog-zoom); changes glide, like a camera
 * moving between the steps of a menu. Everything here is scenery: without
 * WebGL, or before the dog has loaded, the picture stands by itself.
 */
export type StageScene = { title: true } | { area: string; light: MenuLight };
export interface MenuStage {
  element: HTMLElement;
  /** Between the sky and the land, where the title stands. */
  horizon: HTMLElement;
  scene(next: StageScene): void;
  dogs(looks: readonly MenuDogLook[], pose?: MenuDogPose): void;
  pose(pose: MenuDogPose): void;
  turn(by: number): void;
  /** Read the stylesheet again after the screen changes what it shows. */
  settle(): void;
  setActive(active: boolean): void;
}
const ART = `${import.meta.env.BASE_URL}art/menus3d/scenes/`;
/** How far down the title's picture its hills meet the sky. */
const HORIZON = .548;
const FADE = 650, GLIDE = 850;

/** Where the dog's middle is in the picture, as parts of its width and height. */
export function dogInPicture(shot: MenuShot): { u: number; v: number } {
  const { at, toward } = shotCamera(shot), middle = [0, .36, 0];
  const ahead = toward.map((v, i) => v - at[i]), length = Math.hypot(...ahead), f = ahead.map(v => v / length);
  const flat = Math.hypot(f[0], f[2]), right = [-f[2] / flat, 0, f[0] / flat];
  const up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
  const to = middle.map((v, i) => v - at[i]), dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const depth = dot(to, f), tan = Math.tan(shot.fov * Math.PI / 360);
  return { u: .5 + dot(to, right) / (depth * tan * SCENE_WIDTH / SCENE_HEIGHT) / 2, v: .5 - dot(to, up) / (depth * tan) / 2 };
}
/** The part of the picture that fills a window with the dog where it is wanted, or as near as the picture's edges allow. */
export function cropFor(shot: MenuShot, width: number, height: number, want: { x: number; y: number; zoom: number }): { scale: number; x: number; y: number } {
  const scale = Math.max(width / SCENE_WIDTH, height / SCENE_HEIGHT) * Math.max(1, want.zoom), { u, v } = dogInPicture(shot);
  const within = (value: number, room: number) => Math.min(Math.max(value, 0), Math.max(0, room));
  return { scale, x: within(u * SCENE_WIDTH * scale - want.x * width, SCENE_WIDTH * scale - width), y: within(v * SCENE_HEIGHT * scale - want.y * height, SCENE_HEIGHT * scale - height) };
}

export function createMenuStage(host: HTMLElement, options: { quality?: () => Quality } = {}): MenuStage {
  const part = (name: string) => { const el = document.createElement('div'); el.className = name; return el; };
  const element = part('stage'); element.setAttribute('aria-hidden', 'true');
  const back = part('stage-world'), horizon = part('stage-horizon'), land = part('stage-world'), live = part('stage-live'), front = part('stage-world');
  element.append(back, land, live, front, part('stage-shade')); host.prepend(element); element.insertBefore(horizon, land);
  const worlds = [back, land, front];
  let shown = '', shot: MenuShot = TITLE_SHOT, area = TITLE_SHOT.area, tod: TimeOfDay = TITLE_SHOT.tod, turnOf = 0;
  let looks: readonly MenuDogLook[] = [], pose: MenuDogPose = 'stand', active = true;
  let dogs: MenuDogs | null = null, wanted = false;
  let crop: { scale: number; x: number; y: number } | null = null, glide = 0;

  const size = () => ({ width: Math.max(1, element.clientWidth), height: Math.max(1, element.clientHeight) });
  function apply(next: { scale: number; x: number; y: number }): void {
    crop = next;
    for (const world of worlds) world.style.transform = `translate3d(${-next.x}px,${-next.y}px,0) scale(${next.scale})`;
    element.style.setProperty('--horizon', `${HORIZON * SCENE_HEIGHT * next.scale - next.y}px`);
    dogs?.crop({ ...next, ...size() });
  }
  function aim(): { scale: number; x: number; y: number } {
    const style = getComputedStyle(element), read = (name: string, fallback: number) => Number.parseFloat(style.getPropertyValue(name)) || fallback, { width, height } = size();
    return cropFor(shot, width, height, { x: read('--dog-x', .68), y: read('--dog-y', .6), zoom: read('--dog-zoom', 1) });
  }
  function settle(still = false): void {
    cancelAnimationFrame(glide);
    const from = crop, to = aim();
    if (still || !from || reducedMotionActive() || Math.abs(from.x - to.x) + Math.abs(from.y - to.y) + Math.abs(from.scale - to.scale) * 400 < 2) { apply(to); return; }
    const began = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, now - began) / GLIDE), e = 1 - (1 - t) ** 3, mix = (a: number, b: number) => a + (b - a) * e;
      // A little width may be missing at the edges part way; the picture never shows its border.
      const { width, height } = size(), scale = mix(from.scale, to.scale);
      apply({ scale, x: Math.min(mix(from.x, to.x), SCENE_WIDTH * scale - width), y: Math.min(mix(from.y, to.y), SCENE_HEIGHT * scale - height) });
      if (t < 1) glide = requestAnimationFrame(step);
    };
    glide = requestAnimationFrame(step);
  }
  new ResizeObserver(() => settle(true)).observe(element);

  function picture(src: string): Promise<HTMLImageElement | null> {
    const image = new Image(); image.alt = ''; image.decoding = 'async'; image.src = src;
    return image.decode().then(() => image, () => null);
  }
  function lay(world: HTMLElement, image: HTMLImageElement | null, still: boolean): void {
    const old = [...world.children];
    if (image) { if (!still) image.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE, easing: 'ease-in-out' }); world.append(image); }
    if (still) old.forEach(el => el.remove()); else setTimeout(() => old.forEach(el => el.remove()), FADE);
  }
  async function load(): Promise<void> {
    if (dogs || wanted || !looks.length) return;
    wanted = true;
    try {
      const { createMenuDogs } = await import('./menuDog');
      dogs = createMenuDogs(live, { quality: (options.quality ?? matchedQuality)(), onReady: () => { element.dataset.dog = 'live'; } });
      dogs.place(shot, area, tod); dogs.setPose(pose); dogs.setActive(active); dogs.show(looks); settle(true);
    } catch { element.dataset.dog = 'none'; }
  }
  return {
    element, horizon,
    scene(next) {
      const title = 'title' in next, place = title ? TITLE_SHOT.area : sceneArea(next.area), hour = title ? TITLE_SHOT.tod : next.light;
      const name = title ? 'title' : `${place}-${hour}`;
      if (name === shown) return;
      const first = !shown, moved = (title ? TITLE_SHOT : GROUND_SHOTS[place]) !== shot, mine = ++turnOf; shown = name;
      void Promise.all([picture(`${ART}${name}.webp`), picture(`${ART}${name}-front.webp`), title ? picture(`${ART}${name}-land.webp`) : null]).then(([plate, grass, hills]) => {
        if (mine !== turnOf) return;
        const still = first || reducedMotionActive();
        element.dataset.scene = plate ? name : 'none';
        const swap = () => { shot = title ? TITLE_SHOT : GROUND_SHOTS[place]; area = place; tod = hour; dogs?.place(shot, area, tod); };
        // Another ground is another lens: the dog fades out of the one and into the other.
        if (moved && !first) {
          live.classList.add('is-away'); lay(back, plate, still); lay(land, hills, still); lay(front, grass, still);
          setTimeout(() => { swap(); settle(true); live.classList.remove('is-away'); }, still ? 0 : FADE / 2);
        } else {
          lay(back, plate, still); lay(land, hills, still); lay(front, grass, still);
          if (first) { swap(); settle(true); } else setTimeout(swap, FADE / 2);
        }
      });
    },
    dogs(next, as) { looks = next; if (as) { pose = as; dogs?.setPose(as); } if (dogs) dogs.show(next); else void load(); },
    pose(next) { pose = next; dogs?.setPose(next); },
    turn(by) { dogs?.turn(by); },
    settle: () => settle(),
    setActive(value) { active = value; dogs?.setActive(value); },
  };
}
