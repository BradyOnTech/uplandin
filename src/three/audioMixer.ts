import './audioMixer.css';
import { AUDIO_ENABLED_EVENT, AUDIO_MIX_EVENT, AUDIO_MIX_KEY, mergeAudioMix, readAudioMix, serializeAudioMix, type AudioMix } from '../game/audioMix';

/** One shared volume mixer for field/pause settings and hunt preparation. */
const SOUND_KEY = 'uplandin.3d.sound';
const BANDS: readonly { key: keyof AudioMix; label: string }[] = [
  { key: 'master', label: 'Master' },
  { key: 'field', label: 'Field sounds' },
  { key: 'music', label: 'Music' },
];
let nextMixer = 0;

export interface AudioMixerOptions {
  /** Prefix for control ids; also marks the root `data-audio-mixer`. */
  id?: string;
  /** Existing field hook id; defaults to `${id}-mute`. */
  muteId?: string;
  muteLabel?: string;
  heading?: string;
  kicker?: string;
  /** False lets an existing field settings hook own the checkbox listener. */
  manageMute?: boolean;
  compact?: boolean;
}

export interface AudioMixerMount {
  readonly root: HTMLElement;
  /** Re-read persisted gains and sound state into the controls. */
  sync(): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

function soundOn(): boolean {
  try { return typeof localStorage === 'undefined' || localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; }
}
function saveSound(on: boolean): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch { /* optional */ }
}
function storedMix(): AudioMix {
  try { return readAudioMix(typeof localStorage === 'undefined' ? null : localStorage.getItem(AUDIO_MIX_KEY)); } catch { return readAudioMix(null); }
}
function announce(type: string, detail: unknown): void {
  try {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
    window.dispatchEvent(typeof CustomEvent === 'function' ? new CustomEvent(type, { detail }) : new Event(type));
  } catch { /* optional live notification */ }
}
function patchFor(key: keyof AudioMix, value: number): Partial<AudioMix> {
  return key === 'master' ? { master: value } : key === 'field' ? { field: value } : { music: value };
}
const percentOf = (value: number): number => Math.max(0, Math.min(100, Math.round(value * 100)));

export function createAudioMixer(options: AudioMixerOptions = {}): AudioMixerMount {
  const id = options.id ?? `audio-mix-${++nextMixer}`;
  const muteId = options.muteId ?? `${id}-mute`;
  const manageMute = options.manageMute !== false;
  let mix = storedMix();
  const root = el('section', `audio-mixer${options.compact ? ' compact' : ''}`);
  root.dataset.audioMixer = id;
  const headingId = `${id}-heading`;
  root.setAttribute('aria-labelledby', headingId);

  const head = el('div', 'audio-mixer-head'), title = el('div', 'audio-mixer-title');
  const heading = el('h3', '', options.heading ?? 'Volume'); heading.id = headingId;
  title.append(el('p', 'audio-mixer-kicker', options.kicker ?? 'Audio'), heading);
  const mute = el('label', 'audio-mixer-mute');
  mute.htmlFor = muteId;
  const toggle = el('input') as HTMLInputElement;
  toggle.type = 'checkbox'; toggle.id = muteId; toggle.checked = soundOn();
  toggle.setAttribute('role', 'switch');
  const track = el('span', 'audio-mixer-switch'); track.setAttribute('aria-hidden', 'true');
  const state = el('span', 'audio-mixer-mute-state'); state.setAttribute('aria-hidden', 'true');
  mute.append(el('span', '', options.muteLabel ?? 'Sound'), toggle, track, state);
  head.append(title, mute);
  const rows = el('div', 'audio-mixer-rows');
  root.append(head, rows);

  const syncMute = () => {
    const on = toggle.checked;
    state.textContent = on ? 'On' : 'Off';
    root.dataset.sound = on ? 'on' : 'off';
  };
  syncMute();
  if (manageMute) announce(AUDIO_ENABLED_EVENT, toggle.checked);
  toggle.addEventListener('change', () => {
    syncMute();
    if (!manageMute) return;
    saveSound(toggle.checked);
    announce(AUDIO_ENABLED_EVENT, toggle.checked);
  });

  const controls: { key: keyof AudioMix; input: HTMLInputElement; output: HTMLOutputElement }[] = [];
  const paint = (input: HTMLInputElement, output: HTMLOutputElement, percent: number) => {
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    input.style.setProperty('--mix-fill', `${value}%`);
    input.setAttribute('aria-valuetext', `${value}%`);
    output.textContent = `${value}%`;
    return value;
  };
  const commit = (key: keyof AudioMix, percent: number, persist: boolean) => {
    const value = Math.max(0, Math.min(100, Math.round(percent))) / 100;
    mix = mergeAudioMix(mix, patchFor(key, value));
    if (persist) {
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(AUDIO_MIX_KEY, serializeAudioMix(mix)); }
      catch { /* preference only */ }
    }
    announce(AUDIO_MIX_EVENT, { ...mix });
  };
  for (const band of BANDS) {
    const row = el('div', 'audio-mixer-row');
    const input = el('input') as HTMLInputElement, output = el('output', 'audio-mixer-value');
    input.type = 'range'; input.id = `${id}-${band.key}`; input.min = '0'; input.max = '100'; input.step = '1';
    input.value = String(percentOf(mix[band.key])); input.autocomplete = 'off';
    const label = el('label', '', band.label); label.htmlFor = input.id;
    output.setAttribute('for', input.id); output.setAttribute('aria-hidden', 'true');
    paint(input, output, Number(input.value));
    input.addEventListener('input', () => {
      const value = paint(input, output, Number(input.value));
      commit(band.key, value, false);
    });
    input.addEventListener('change', () => {
      const value = paint(input, output, Number(input.value));
      commit(band.key, value, true);
    });
    row.append(label, input, output); rows.append(row);
    controls.push({ key: band.key, input, output });
  }

  // Keep range/switch keys local to the mixer: arrows adjust, Space toggles,
  // but gameplay shortcuts never receive them. Escape/Tab still reach pause
  // and the surrounding dialog focus trap.
  const isolate = (event: KeyboardEvent) => {
    if (event.key === 'Escape' || event.key === 'Tab' || event.key === 'Shift') return;
    event.stopPropagation();
  };
  root.addEventListener('keydown', isolate);
  root.addEventListener('keyup', isolate);

  const sync = () => {
    mix = storedMix();
    for (const { key, input, output } of controls) {
      const value = percentOf(mix[key]);
      input.value = String(value);
      paint(input, output, value);
    }
    toggle.checked = soundOn();
    syncMute();
  };
  return { root, sync };
}

export function mountAudioMixer(container: HTMLElement, options: AudioMixerOptions = {}): AudioMixerMount {
  const mixer = createAudioMixer(options);
  container.replaceChildren(mixer.root);
  return mixer;
}
