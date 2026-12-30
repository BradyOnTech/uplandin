import type { DogStyle } from './dogStyle';

/** A dog younger than this has its own still portrait (tools3d/render-menu-art.mjs `young`). */
export const YOUNG_PORTRAIT_BELOW = .72;

/** Still pictures of a dog in art/menus3d/dogs, best first: each stands in where the one before it is missing. */
export function dogPortraits(model: string, style: DogStyle, coat: string, grown = 1): string[] {
  const own = `${model}-${style}-${coat}`;
  return [...(grown < YOUNG_PORTRAIT_BELOW ? [`${own}-young`] : []), own, `${model}-${style}`, model];
}

/** Put the best portrait there is on an image, and say so if there is none. */
export function showDogPortrait(image: HTMLImageElement, names: readonly string[], none?: () => void): void {
  const base = `${import.meta.env.BASE_URL}art/menus3d/dogs/`; let next = 0;
  const load = () => { if (next < names.length) image.src = `${base}${names[next++]}.webp`; else { image.removeEventListener('error', load); none?.(); } };
  image.addEventListener('error', load); load();
}
