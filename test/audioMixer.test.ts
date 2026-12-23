import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_ENABLED_EVENT, AUDIO_MIX_EVENT, AUDIO_MIX_KEY } from '../src/game/audioMix';
import { createAudioMixer, mountAudioMixer } from '../src/three/audioMixer';

type Listener = (event: any) => void;
class Node {
  listeners = new Map<string, Listener[]>();
  parentElement: Element | null = null;
  addEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type) ?? []; list.push(listener); this.listeners.set(type, list);
  }
}
class Element extends Node {
  children: Element[] = [];
  attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  style = { values: new Map<string, string>(), setProperty(name: string, value: string) { this.values.set(name, value); } };
  textContent = ''; className = ''; id = ''; type = ''; value = ''; checked = false; htmlFor = ''; autocomplete = '';
  constructor(public tagName: string) { super(); }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); if (name === 'id') this.id = String(value); if (name === 'class') this.className = String(value); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  append(...children: Element[]) { for (const child of children) { child.parentElement = this; this.children.push(child); } }
  replaceChildren(...children: Element[]) { for (const child of this.children) child.parentElement = null; this.children = []; this.append(...children); }
}
type Root = Element | HTMLElement;
const asElement = (root: Root) => root as unknown as Element;
const nodes = (root: Root, out: Element[] = []): Element[] => { for (const child of asElement(root).children) { out.push(child); nodes(child, out); } return out; };
function installDom() {
  const byId = (root: Element, id: string): Element | null => {
    for (const child of root.children) { if (child.id === id) return child; const found = byId(child, id); if (found) return found; }
    return null;
  };
  const body = new Element('BODY');
  const document = { body, createElement: (tag: string) => new Element(tag.toUpperCase()), getElementById: (id: string) => byId(body, id) };
  vi.stubGlobal('document', document);
  return { body, document };
}
function fire(target: Root, type: string, props: Record<string, unknown> = {}) {
  const event: any = { type, defaultPrevented: false, stopped: false, stopPropagation() { event.stopped = true; }, ...props };
  for (let node: Element | null = asElement(target); node; node = node.parentElement) {
    for (const listener of [...node.listeners.get(type) ?? []]) listener.call(node, event);
    if (event.stopped) break;
  }
  return event;
}
const byId = (root: Root, id: string) => nodes(root).find(node => node.id === id) as Element | undefined;

describe('the shared sound mixer', () => {
  let storage: Map<string, string>, dom: ReturnType<typeof installDom>, events: { type: string; detail: any }[];
  const slot = () => { const element = dom.document.createElement('div'); dom.body.append(element); return element as unknown as HTMLElement; };
  const storedMix = () => storage.get(AUDIO_MIX_KEY) ?? '';
  beforeEach(() => {
    storage = new Map(); events = [];
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } });
    vi.stubGlobal('window', { dispatchEvent: (event: any) => { events.push({ type: event.type, detail: event.detail }); return true; } });
    dom = installDom();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('renders persisted 0–100 percent controls, applies live on input and persists on change', () => {
    const original = JSON.stringify({ master: .4, field: .75, music: 0 });
    storage.set(AUDIO_MIX_KEY, original); storage.set('uplandin.3d.sound', 'off');
    const mount = slot(), mixer = mountAudioMixer(mount, { id: 'settings-sound', compact: true });
    expect(mixer.root.parentElement).toBe(mount);
    expect(mixer.root.className).toContain('compact');
    expect(mixer.root.getAttribute('aria-labelledby')).toBe('settings-sound-heading');
    expect(byId(mixer.root, 'settings-sound-heading')?.textContent).toBe('Volume');
    for (const [key, initial, label] of [['master', '40', '40%'], ['field', '75', '75%'], ['music', '0', '0%']] as const) {
      const input = byId(mixer.root, `settings-sound-${key}`)!;
      const output = nodes(mixer.root).find(n => n.tagName === 'OUTPUT' && n.getAttribute('for') === `settings-sound-${key}`)!;
      expect(input.value).toBe(initial); expect(input.getAttribute('aria-valuetext')).toBe(label);
      expect(output.textContent).toBe(label);
    }
    expect(events).toEqual([{ type: AUDIO_ENABLED_EVENT, detail: false }]);
    const master = byId(mixer.root, 'settings-sound-master')!;
    expect(master.style.values.get('--mix-fill')).toBe('40%');
    master.value = '62';
    fire(master, 'input');
    expect(events.at(-1)).toEqual({ type: AUDIO_MIX_EVENT, detail: { master: .62, field: .75, music: 0 } });
    expect(storedMix()).toBe(original); // live while dragging; storage waits for change
    expect(nodes(mixer.root).find(n => n.tagName === 'OUTPUT' && n.getAttribute('for') === master.id)?.textContent).toBe('62%');
    expect(master.style.values.get('--mix-fill')).toBe('62%');
    fire(master, 'change');
    expect(storedMix()).toBe(JSON.stringify({ master: .62, field: .75, music: 0 }));
    expect(events.at(-1)).toEqual({ type: AUDIO_MIX_EVENT, detail: { master: .62, field: .75, music: 0 } });

    const mute = byId(mixer.root, 'settings-sound-mute')!;
    expect(mute.checked).toBe(false); expect(mixer.root.dataset.sound).toBe('off');
    mute.checked = true; fire(mute, 'change');
    expect(storage.get('uplandin.3d.sound')).toBe('on');
    expect(mixer.root.dataset.sound).toBe('on');
    expect(events.at(-1)).toEqual({ type: AUDIO_ENABLED_EVENT, detail: true });
    expect(storedMix()).toBe(JSON.stringify({ master: .62, field: .75, music: 0 }));
    expect(mute.getAttribute('role')).toBe('switch');
    expect(nodes(mixer.root).some(n => n.textContent === 'On')).toBe(true);
  });

  it('keeps range and switch keys local while leaving Escape and Tab to pause and dialog focus', () => {
    const mixer = mountAudioMixer(slot(), { id: 'keys-sound' });
    const seen: string[] = [];
    dom.body.addEventListener('keydown', (event: any) => seen.push(event.key));
    const input = byId(mixer.root, 'keys-sound-field')!, mute = byId(mixer.root, 'keys-sound-mute')!;
    for (const key of ['ArrowRight', 'ArrowDown', 'Home', 'End', 'a', ' ']) { fire(input, 'keydown', { key }); fire(mute, 'keydown', { key }); }
    expect(seen).toEqual([]);
    fire(input, 'keydown', { key: 'Tab' }); fire(input, 'keydown', { key: 'Escape' });
    expect(seen).toEqual(['Tab', 'Escape']);
  });

  it('can leave mute handling to the existing field hook and still reflects its state', () => {
    storage.set('uplandin.3d.sound', 'off');
    const mixer = mountAudioMixer(slot(), { id: 'field-audio', muteId: 'sound-setting', manageMute: false, compact: true });
    const mute = byId(mixer.root, 'sound-setting')!;
    expect(mute.checked).toBe(false); expect(events).toEqual([]);
    mute.checked = true; fire(mute, 'change');
    expect(mixer.root.dataset.sound).toBe('on');
    expect(events).toEqual([]); expect(storage.get('uplandin.3d.sound')).toBe('off');
    // Sync refreshes from persisted gains and sound state after an external change.
    storage.set(AUDIO_MIX_KEY, JSON.stringify({ master: .2, field: .3, music: .4 })); storage.set('uplandin.3d.sound', 'off');
    mixer.sync();
    expect(byId(mixer.root, 'field-audio-master')?.value).toBe('20');
    expect(byId(mixer.root, 'field-audio-music')?.value).toBe('40');
    expect(mute.checked).toBe(false); expect(mixer.root.dataset.sound).toBe('off');
  });

  it('creates a standalone mixer with generated ids and full defaults when no options are supplied', () => {
    const mixer = createAudioMixer();
    expect(mixer.root.dataset.audioMixer).toMatch(/^audio-mix-/);
    expect(nodes(mixer.root).filter(n => n.tagName === 'INPUT' && n.type === 'range').map(n => n.value)).toEqual(['100', '100', '100']);
    expect(nodes(mixer.root).find(n => n.getAttribute('role') === 'switch')).toBeDefined();
    const id = mixer.root.dataset.audioMixer!;
    expect(nodes(mixer.root).every(n => !n.id || n.id.startsWith(id))).toBe(true);
  });
});
