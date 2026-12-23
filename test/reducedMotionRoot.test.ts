import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const rootPath = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

function fixture(options: { stored?: Record<string, string>; media?: boolean } = {}) {
  vi.resetModules();
  const data = new Map(Object.entries(options.stored ?? {}));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  });
  let media = !!options.media;
  const mediaListeners = new Set<() => void>();
  const mq = {
    get matches() { return media; },
    addEventListener: (_type: string, listener: () => void) => { mediaListeners.add(listener); },
    removeEventListener: (_type: string, listener: () => void) => { mediaListeners.delete(listener); },
  };
  const win = Object.assign(new EventTarget(), { matchMedia: () => mq as unknown as MediaQueryList });
  const comfortListeners = new Set<EventListenerOrEventListenerObject>();
  const add = win.addEventListener.bind(win), remove = win.removeEventListener.bind(win);
  win.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, opts?: AddEventListenerOptions | boolean) => {
    if (type === 'uplandin:camera-comfort-change') comfortListeners.add(listener);
    return add(type, listener, opts);
  }) as typeof win.addEventListener;
  win.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, opts?: EventListenerOptions | boolean) => {
    if (type === 'uplandin:camera-comfort-change') comfortListeners.delete(listener);
    return remove(type, listener, opts);
  }) as typeof win.removeEventListener;
  vi.stubGlobal('window', win);
  const attrs = new Map<string, string>();
  const documentElement = {
    setAttribute(name: string, value: string) { attrs.set(name, String(value)); },
    removeAttribute(name: string) { attrs.delete(name); },
    getAttribute(name: string) { return attrs.get(name) ?? null; },
  };
  vi.stubGlobal('document', { documentElement });
  return {
    data, win, mediaListeners, comfortListeners, documentElement, attrs,
    setMedia(next: boolean) { media = next; for (const listener of [...mediaListeners]) listener(); },
  };
}

describe('effective reduced motion mirrored on the document root', () => {
  it('initializes from the shared preference, follows explicit and device changes, and removes its single listener on release', async () => {
    const f = fixture({ media: false });
    const comfort = await import('../src/three/cameraComfort');
    expect(f.attrs.has(comfort.MOTION_ROOT_ATTRIBUTE)).toBe(false); // media fallback governs before init

    const release = comfort.bindReducedMotionRoot();
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('full');
    expect(f.comfortListeners.size).toBe(1); expect(f.mediaListeners.size).toBe(1);

    // Device change is live while the preference remains `system`.
    f.setMedia(true);
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('reduce');

    // Explicit Full overrides a reduced device; device changes no longer override it.
    comfort.saveMotionPreference('full');
    f.win.dispatchEvent(new Event(comfort.CAMERA_COMFORT_EVENT));
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('full');
    f.setMedia(false); f.setMedia(true);
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('full');

    // Explicit On overrides a full device.
    comfort.saveMotionPreference('reduce');
    f.win.dispatchEvent(new Event(comfort.CAMERA_COMFORT_EVENT));
    f.setMedia(false);
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('reduce');
    comfort.saveMotionPreference('full');
    f.win.dispatchEvent(new Event(comfort.CAMERA_COMFORT_EVENT));
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('full');

    // Reset to the device setting follows the media query live again.
    comfort.saveMotionPreference('system');
    f.win.dispatchEvent(new Event(comfort.CAMERA_COMFORT_EVENT));
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('full');
    f.setMedia(true);
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('reduce');

    // A second screen/consumer shares the same subscription; releasing one keeps it.
    const second = comfort.bindReducedMotionRoot();
    expect(f.comfortListeners.size).toBe(1); expect(f.mediaListeners.size).toBe(1);
    release();
    expect(f.comfortListeners.size).toBe(1); expect(f.mediaListeners.size).toBe(1);
    f.setMedia(false);
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('full');

    second();
    expect(f.comfortListeners.size).toBe(0); expect(f.mediaListeners.size).toBe(0);
    expect(f.attrs.has(comfort.MOTION_ROOT_ATTRIBUTE)).toBe(false);
    f.setMedia(true);
    expect(f.attrs.has(comfort.MOTION_ROOT_ATTRIBUTE)).toBe(false);
  });

  it('starts explicit reduce even when the device does not prefer reduced motion', async () => {
    const f = fixture({ stored: { 'uplandin.3d.motion': 'reduce' }, media: false });
    const comfort = await import('../src/three/cameraComfort');
    const release = comfort.bindReducedMotionRoot();
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('reduce');
    f.setMedia(true); f.setMedia(false);
    expect(f.attrs.get(comfort.MOTION_ROOT_ATTRIBUTE)).toBe('reduce');
    release();
  });
});

function extractMotionBlocks(css: string): { blocks: string[]; outside: string } {
  const marker = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g;
  const blocks: string[] = [];
  let outside = '', last = 0, match: RegExpExecArray | null;
  while ((match = marker.exec(css))) {
    outside += css.slice(last, match.index);
    let i = marker.lastIndex, depth = 1;
    const start = i;
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    blocks.push(css.slice(start, i - 1));
    last = i;
    marker.lastIndex = i;
  }
  outside += css.slice(last);
  return { blocks, outside };
}

describe('3D CSS follows the mirrored root state as well as the media fallback', () => {
  const expectedSelectors: Record<string, string[]> = {
    'src/three/assists.css': ['.assist-chip', '.assist-switch-track', '.assist-switch-track::after'],
    'src/three/audioMixer.css': ['.audio-mixer-switch', '.audio-mixer-switch::after'],
    'src/three/cameraComfort.css': ['.camera-comfort *'],
    'src/three/field.css': ['#dog-locator', '#hit-marker.pop', 'button', '#field-dial-needle', '.field-wind-arrow', '.field-mark'],
    'src/three/fieldJournalMenus.css': ['.field-notes-ledger .tailgate-print', '.field-notes-ledger .tailgate-print:hover'],
    'src/three/fieldMenus.css': ['#field-overlay button', '#field-overlay a', '#hunt-summary button', '#field-map button', 'body #hunt-arrival button'],
    'src/three/falconry.css': ['.falconry-actions button', '.falconry-actions button:active'],
    'src/three/fitPager.css': ['.fit-dot'],
    'src/three/home.css': ['a', 'button', 'a:active', 'button:active'],
    'src/three/huntArrival.css': ['body #hunt-arrival button:active'],
    'src/three/huntJournal.css': ['#hunt-journal-close', '#hunt-journal-close:active'],
    'src/three/menuSelect.css': ['button.menu-select-trigger', 'button.menu-select-option', '.menu-select-chevron'],
    'src/three/preparation.css': ['*', '*::before', '*::after'],
    'src/three/shotFeedback.css': ['#shot-callout.shot-cue.pop', '#hit-marker.shot-hit-marker.pop'],
    'src/three/shotgunViewer.css': ['button', '.primary', 'button:active', '.primary:active'],
    'src/three/signatureHuntCard.css': ['.sh-entry', '.sh-entry:active'],
  };
  const mediaPrefix = ':root:not([data-reduced-motion="full"])';
  const attrPrefix = ':root[data-reduced-motion="reduce"]';
  const norm = (value: string) => value.replace(/\s+/g, ' ').trim();

  it('keeps the media fallback before init, applies explicit reduce, and lets explicit full override the device query', () => {
    for (const [file, expected] of Object.entries(expectedSelectors)) {
      const css = readFileSync(rootPath(`../${file}`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const { blocks, outside } = extractMotionBlocks(css);
      expect(blocks.length, `${file} should keep its media fallback`).toBeGreaterThan(0);

      const mediaSelectors = new Set<string>();
      for (const block of blocks) {
        // Every rule in the original fallback is gated so root[full] can opt out.
        const rules = block.split('}').map(part => part.split('{')[0].trim()).filter(Boolean);
        for (const rule of rules) {
          for (const selector of rule.split(',').map(norm).filter(Boolean)) {
            expect(selector.startsWith(mediaPrefix), `${file}: ${selector} must be gated by root:not([full])`).toBe(true);
            mediaSelectors.add(norm(selector.slice(mediaPrefix.length)));
          }
        }
      }

      const attrSelectors = new Set<string>();
      const attrRule = /([^{}]*:root\[data-reduced-motion="reduce"\][^{}]*)\{/g;
      let match: RegExpExecArray | null;
      while ((match = attrRule.exec(outside))) {
        for (const selector of match[1].split(',').map(norm).filter(Boolean)) {
          expect(selector.startsWith(attrPrefix), `${file}: ${selector} must be scoped to root reduce`).toBe(true);
          attrSelectors.add(norm(selector.slice(attrPrefix.length)));
        }
      }

      for (const selector of mediaSelectors) {
        expect(attrSelectors.has(selector), `${file}: explicit reduce needs ${selector}`).toBe(true);
      }
      for (const selector of expected) {
        expect(attrSelectors.has(selector), `${file}: missing explicit-reduce selector ${selector}`).toBe(true);
      }
    }
  });

  it('binds the shared root mirror on each loaded 3D entry screen', () => {
    for (const file of ['main3d.ts', 'home.ts', 'preparation.ts', 'trainingPreparation.ts', 'shotgunViewer.ts']) {
      const source = readFileSync(rootPath(`../src/three/${file}`), 'utf8');
      expect(source).toContain('bindReducedMotionRoot()');
      expect(source).toMatch(/import \{[^}]*bindReducedMotionRoot[^}]*\} from '\.\/cameraComfort';/);
    }
  });
});
