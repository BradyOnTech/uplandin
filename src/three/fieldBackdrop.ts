import { sceneArea, sceneLight } from './menuScenes';

/**
 * While a ground is being built, the picture it was chosen from stands in for
 * it, and gives way to the real thing once that can be seen.
 */
export function showFieldBackdrop(overlay: HTMLElement, params: URLSearchParams): void {
  const area = params.get('area');
  if (!area || params.has('capture')) return;
  const backdrop = document.createElement('div'), name = `${import.meta.env.BASE_URL}art/menus3d/scenes/${sceneArea(area)}-${sceneLight(params.get('tod'))}`;
  backdrop.className = 'field-backdrop'; backdrop.setAttribute('aria-hidden', 'true');
  for (const src of [`${name}.webp`, `${name}-front.webp`]) {
    const image = new Image(); image.alt = ''; image.decoding = 'async'; image.src = src;
    image.addEventListener('error', () => image.remove(), { once: true }); backdrop.append(image);
  }
  overlay.prepend(backdrop);
}
export function leaveFieldBackdrop(): void {
  const backdrop = document.querySelector('.field-backdrop');
  if (!backdrop) return;
  // Two frames: the first may still be the one the world was finished in.
  requestAnimationFrame(() => requestAnimationFrame(() => backdrop.classList.add('is-away')));
  setTimeout(() => backdrop.remove(), 1000);
}
