import './padMenus.css';
import { PAD, whilePadConnected, type PadReader } from './gamepad';

/**
 * Walking the menus with a controller. The menus are ordinary buttons, links
 * and sliders, so a push of the stick moves focus to the nearest one that way
 * and A presses it; no menu needs its own controller code.
 */
export interface Box { left: number; top: number; right: number; bottom: number }
export type Way = 'up' | 'down' | 'left' | 'right';

/** The box a push from `from` lands on, or -1. Near and in line beats merely near. */
export function nearestBox(from: Box, boxes: readonly Box[], way: Way): number {
  const flat = way === 'left' || way === 'right', sign = way === 'right' || way === 'down' ? 1 : -1;
  const cx = (from.left + from.right) / 2, cy = (from.top + from.bottom) / 2;
  let best = -1, least = Infinity;
  boxes.forEach((box, i) => {
    const dx = (box.left + box.right) / 2 - cx, dy = (box.top + box.bottom) / 2 - cy;
    const along = (flat ? dx : dy) * sign;
    if (along <= 2) return;
    // Sideways distance counts only past the overlap of the two boxes.
    const aside = flat ? Math.max(0, box.top - from.bottom, from.top - box.bottom) : Math.max(0, box.left - from.right, from.left - box.right);
    const off = Math.abs(flat ? dy : dx);
    // A push sideways must not wander to another row.
    if (flat && aside > along * 1.5) return;
    const score = along + aside * 3 + off * .35;
    if (score < least) { least = score; best = i; }
  });
  return best;
}

const CONTROLS = 'button,select,input,a[href],summary,[tabindex="0"]';
const shown = (element: HTMLElement) => !element.closest('[hidden]') && !element.matches(':disabled') && element.getClientRects().length > 0
  && getComputedStyle(element).visibility !== 'hidden';

/** The menu on top: an open dialog, then the field's own screens, then the page. */
export function topMenu(doc: Document = document): HTMLElement | null {
  const dialogs = doc.querySelectorAll<HTMLElement>('dialog[open]');
  if (dialogs.length) return dialogs[dialogs.length - 1];
  for (const id of ['photo-panel', 'field-map', 'hunt-summary', 'field-overlay']) {
    const panel = doc.getElementById(id);
    if (panel && !panel.hidden && panel.getClientRects().length) return panel;
  }
  return doc.getElementById('game3d') ? null : doc.body;
}

function press(key: string, target: Element | null): void {
  (target ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }));
}

function nudge(input: HTMLInputElement, by: 1 | -1): void {
  const before = input.value;
  if (by > 0) input.stepUp(); else input.stepDown();
  if (input.value === before) return;
  input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
}

function move(menu: HTMLElement, way: Way): void {
  const at = document.activeElement instanceof HTMLElement && menu.contains(document.activeElement) ? document.activeElement : null;
  const by = way === 'right' ? 1 : way === 'left' ? -1 : 0;
  if (by && at instanceof HTMLInputElement && at.type === 'range') { nudge(at, by); return; }
  if (by && at instanceof HTMLSelectElement) {
    const next = at.selectedIndex + by;
    if (next >= 0 && next < at.options.length) { at.selectedIndex = next; at.dispatchEvent(new Event('change', { bubbles: true })); }
    return;
  }
  const items = Array.from(menu.querySelectorAll<HTMLElement>(CONTROLS)).filter(item => item !== at && shown(item)
    && !item.matches('[role="region"],section,canvas,[aria-hidden="true"]'));
  if (!items.length) return;
  const next = at ? items[nearestBox(at.getBoundingClientRect(), items.map(item => item.getBoundingClientRect()), way)]
    : menu.querySelector<HTMLElement>('.primary:not([hidden])') ?? items[0];
  next?.focus(); next?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function back(menu: HTMLElement): void {
  const before = document.activeElement;
  press('Escape', menu.contains(before) ? before : menu);
  if (menu instanceof HTMLDialogElement && menu.open) {
    const close = menu.querySelector<HTMLElement>('[class*="close"],[aria-label^="Close"]');
    if (close) close.click(); else menu.close();
  } else if (menu === document.body) document.querySelector<HTMLElement>('[data-pad-back],.menu-back,a[class*="back"],button[class*="back"]')?.click();
}

function turnTab(menu: HTMLElement, by: 1 | -1): void {
  const tabs = Array.from(menu.querySelectorAll<HTMLElement>('[role="tab"]')).filter(shown);
  if (!tabs.length) return;
  const at = tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true');
  const next = tabs[(at + by + tabs.length) % tabs.length];
  next.click(); next.focus();
}

/** Held directions repeat, slowly at first, as a held arrow key does. */
export class PadRepeat {
  private way: Way | null = null;
  private wait = 0;
  step(way: Way | null, dt: number): Way | null {
    if (way !== this.way) { this.way = way; this.wait = .38; return way; }
    if (!way) return null;
    this.wait -= dt;
    if (this.wait > 0) return null;
    this.wait += .11;
    return way;
  }
}

export function padWay(reader: PadReader): Way | null {
  if (reader.isHeld(PAD.UP)) return 'up';
  if (reader.isHeld(PAD.DOWN)) return 'down';
  if (reader.isHeld(PAD.LEFT)) return 'left';
  if (reader.isHeld(PAD.RIGHT)) return 'right';
  const stick = reader.left();
  if (Math.hypot(stick.x, stick.y) < .5) return null;
  return Math.abs(stick.x) > Math.abs(stick.y) ? stick.x > 0 ? 'right' : 'left' : stick.y > 0 ? 'down' : 'up';
}

const repeat = new PadRepeat();
export function stepPadMenu(menu: HTMLElement, reader: PadReader, dt: number): void {
  const way = repeat.step(padWay(reader), dt);
  if (way) move(menu, way);
  if (reader.pressed(PAD.A)) {
    const at = document.activeElement;
    if (at instanceof HTMLElement && at !== document.body && menu.contains(at)) at.click(); else move(menu, 'down');
  }
  if (reader.pressed(PAD.B)) back(menu);
  if (reader.pressed(PAD.LB)) turnTab(menu, -1);
  if (reader.pressed(PAD.RB)) turnTab(menu, 1);
  const scroll = reader.right();
  if (scroll.y) {
    let pane: Element | null = document.activeElement ?? menu;
    while (pane && !(pane.scrollHeight > pane.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(pane).overflowY))) pane = pane.parentElement;
    (pane ?? document.scrollingElement)?.scrollBy(0, scroll.y * 1100 * dt);
  }
}

/** Controller menus for the pages that are only menus. */
export function bindPadMenus(): void {
  whilePadConnected((reader, dt) => { const menu = topMenu(); if (menu) stepPadMenu(menu, reader, dt); });
}
