import type { Engine } from './engine';
import { PAD, padInUse, padPreferences, savePadPreferences, whilePadConnected, type PadReader } from './gamepad';
import { stepPadMenu, topMenu } from './padMenus';
import type { PlayerSystem } from './subsystems/player';

/**
 * The hunt on a controller. Left stick walks (click it to run), right stick
 * looks and swings, the left trigger shoulders the gun and the right one
 * fires. Commands go through the same events and keys as every other input,
 * so the hunt has one set of rules.
 */
/** Full stick turns this fast, radians per second, before the sight narrows it. */
const TURN = 2.9, TILT = 1.75;
/** The gun up slows the swing further, for the lead. */
const MOUNTED = .74;

export interface FieldPadHost {
  engine: Engine;
  falconry: boolean;
  signal: AbortSignal;
  pause(): void;
  resume(): void;
  photo(): void;
  photoOpen(): boolean;
}

/** A key as the field already understands it. */
function tap(target: EventTarget, code: string, key: string): void {
  for (const type of ['keydown', 'keyup']) target.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true }));
}

export function bindFieldPad(host: FieldPadHost): PadReader {
  const { engine, signal } = host, { events, renderer } = engine.ctx, canvas = renderer.domElement;
  let preferences = padPreferences(), running = false, photographing = false, mapWait = 0;
  const act = (detail: string | { action: string; source: string }) => events.dispatchEvent(new CustomEvent('hunt-action', { detail }));
  events.addEventListener('pad-preferences', () => { preferences = padPreferences(); }, { signal });

  const reader = whilePadConnected((pad, dt) => {
    document.body.classList.toggle('pad-known', pad.connected);
    const player = engine.ctx.get<PlayerSystem>('player');
    // photoMode.ts reads the controller itself; the press that closes it is spent there.
    if (host.photoOpen() || photographing) { photographing = host.photoOpen(); player.padMove(0, 0, false); return; }
    const menu = topMenu();
    if (menu || engine.ctx.paused) {
      player.padMove(0, 0, false); running = false;
      if (menu?.id === 'field-map') stepMap(menu, pad, dt);
      else if (menu) stepPadMenu(menu, pad, dt);
      // The walk out from the truck: the one button on screen skips it.
      else if (document.body.classList.contains('hunt-arriving') && (pad.pressed(PAD.A) || pad.pressed(PAD.B))) (document.activeElement as HTMLElement | null)?.click();
      if (pad.pressed(PAD.START) && (!menu || menu.id === 'field-overlay')) host.resume();
      return;
    }
    if (pad.pressed(PAD.START)) { host.pause(); return; }
    if (pad.pressed(PAD.R3)) { host.photo(); return; }
    if (pad.pressed(PAD.BACK)) { tap(canvas, 'KeyM', 'm'); return; }
    const walk = pad.left(), look = pad.right(1.9);
    const aiming = pad.isHeld(PAD.LT) && !host.falconry;
    if (pad.pressed(PAD.L3)) running = !running;
    if (Math.hypot(walk.x, walk.y) < .35 || aiming) running = false;
    player.padMove(walk.x, walk.y, running);
    const speed = preferences.look * (aiming ? MOUNTED : 1) * dt;
    if (look.x || look.y) player.padTurn(engine.ctx, look.x * TURN * speed, look.y * TILT * speed * (preferences.invertY ? -1 : 1));
    if (pad.pressed(PAD.LB) || pad.released(PAD.LB)) events.dispatchEvent(new CustomEvent('look-closer', { detail: pad.isHeld(PAD.LB) }));
    if (pad.pressed(PAD.B)) act('recall');
    if (host.falconry) {
      if (pad.pressed(PAD.RT)) tap(canvas, 'Space', ' ');
      if (pad.pressed(PAD.A)) tap(canvas, 'KeyE', 'e');
      if (pad.pressed(PAD.X)) tap(canvas, 'KeyR', 'r');
      if (pad.pressed(PAD.Y)) tap(canvas, 'KeyF', 'f');
      return;
    }
    if (pad.pressed(PAD.LT)) act('mount');
    if (pad.released(PAD.LT)) act('lower');
    if (pad.pressed(PAD.RT)) act({ action: 'fire', source: 'pad' });
    if (pad.pressed(PAD.X)) act('reload');
    if (pad.pressed(PAD.A)) tap(canvas, 'KeyE', 'e');
    if (pad.pressed(PAD.RB)) act('address');
    if (pad.pressed(PAD.DOWN)) act('whoa');
    if (pad.pressed(PAD.UP)) act('release');
    if (pad.pressed(PAD.RIGHT)) act('cast');
    if (pad.pressed(PAD.LEFT)) act('dead');
  }, signal);

  function stepMap(menu: HTMLElement, pad: PadReader, dt: number): void {
    if (pad.pressed(PAD.B) || pad.pressed(PAD.BACK) || pad.pressed(PAD.START)) { tap(menu, 'Escape', 'Escape'); return; }
    if (pad.pressed(PAD.RT) || pad.pressed(PAD.RB)) tap(menu, 'Equal', '+');
    if (pad.pressed(PAD.LT) || pad.pressed(PAD.LB)) tap(menu, 'Minus', '-');
    if (pad.pressed(PAD.Y)) menu.querySelector<HTMLElement>('[data-map-action="hunter"]')?.click();
    if (pad.pressed(PAD.X)) menu.querySelector<HTMLElement>('[data-map-action="fit"]')?.click();
    const stick = pad.left();
    mapWait -= dt;
    if (mapWait > 0) return;
    mapWait = .07;
    if (Math.abs(stick.x) > .4 || pad.isHeld(PAD.LEFT) || pad.isHeld(PAD.RIGHT)) tap(menu, stick.x > 0 || pad.isHeld(PAD.RIGHT) ? 'ArrowRight' : 'ArrowLeft', '');
    if (Math.abs(stick.y) > .4 || pad.isHeld(PAD.UP) || pad.isHeld(PAD.DOWN)) tap(menu, stick.y > 0 || pad.isHeld(PAD.DOWN) ? 'ArrowDown' : 'ArrowUp', '');
  }

  const shake = (strong: number, weak: number, ms: number) => { if (preferences.rumble && padInUse()) reader.rumble(strong, weak, ms); };
  events.addEventListener('gun-fired', () => shake(1, .7, 170), { signal });
  events.addEventListener('close-flush', event => {
    const intensity = Math.min(1, Math.max(0, (event as CustomEvent<{ intensity: number }>).detail?.intensity ?? .5));
    shake(.1 * intensity, .75 * intensity, 260);
  }, { signal });
  return reader;
}

const row = (words: string, control: HTMLElement) => {
  const label = document.createElement('label'); label.append(`${words} `, control); return label;
};

/** Settings and the field guide's card; both stay hidden until a controller is seen. */
export function mountPadSettings(settings: HTMLElement | null, guide: HTMLElement | null, events: EventTarget, falconry: boolean): void {
  if (settings) {
    const section = document.createElement('section'), value = padPreferences();
    section.className = 'field-settings-group pad-options'; section.id = 'pad-options';
    section.innerHTML = '<p class="field-section-kicker">CONTROLLER</p><h3>Stick &amp; vibration</h3>';
    const look = document.createElement('input'), shown = document.createElement('output');
    look.type = 'range'; look.min = '0.5'; look.max = '2'; look.step = '0.1'; look.id = 'pad-look'; look.value = String(value.look);
    shown.id = 'pad-look-value'; shown.textContent = `${value.look.toFixed(1)}×`;
    const invert = document.createElement('input'), rumble = document.createElement('input');
    invert.type = rumble.type = 'checkbox'; invert.checked = value.invertY; rumble.checked = value.rumble;
    const label = row('Look speed', shown); label.htmlFor = look.id;
    section.append(label, look, row('Invert look', invert), row('Vibration', rumble));
    const save = () => {
      shown.textContent = `${Number(look.value).toFixed(1)}×`;
      savePadPreferences({ look: Number(look.value), invertY: invert.checked, rumble: rumble.checked });
      events.dispatchEvent(new Event('pad-preferences'));
    };
    for (const input of [look, invert, rumble]) input.addEventListener('input', save);
    settings.append(section);
  }
  if (guide) {
    const lines: [string, string][] = falconry ? [['Sticks', 'Walk and look; click the left stick to run'], ['RT', 'Slip the hawk'], ['A', 'Pick up the hawk'], ['X', 'Recall the hawk'], ['Y', 'Follow the hawk'], ['B', 'Whistle the dog'], ['LB', 'Hold to look closer'], ['View · Menu', 'Survey map · Pause']]
      : [['Sticks', 'Walk and look; click the left stick to run'], ['LT · RT', 'Hold to raise the gun · Shoot'], ['X', 'Reload'], ['LB', 'Hold to look closer'], ['B', 'Whistle: recall, or send on from heel'], ['D-pad ↓ ↑', 'Whoa · Hunt on'], ['A', 'Good dog, or send the flusher in'], ['D-pad → ←', 'Cast where you face · Dead bird'], ['RB', 'Two dogs: talk to one, or both'], ['Right stick click', 'Photo mode'], ['View · Menu', 'Survey map · Pause']];
    const card = document.createElement('section');
    card.tabIndex = 0; card.className = 'field-help-card pad-instructions'; card.setAttribute('aria-labelledby', 'help-pad-title');
    card.innerHTML = `<p class="field-help-kicker">Controller</p><h4 id="help-pad-title">On a gamepad</h4><dl class="field-help-keys">${lines.map(([key, words]) => `<div><dt><kbd>${key}</kbd></dt><dd>${words}</dd></div>`).join('')}</dl>`;
    guide.append(card);
  }
}
