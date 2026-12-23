import { afterEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: any) => void;
class FakeNode {
  listeners = new Map<string, Listener[]>();
  parentElement: FakeElement | null = null;
  addEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type) ?? []; list.push(listener); this.listeners.set(type, list);
  }
  removeEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(type, list.filter(item => item !== listener));
  }
}
class FakeClassList {
  private readonly set = new Set<string>();
  add(...names: string[]) { for (const name of names) this.set.add(name); }
  remove(...names: string[]) { for (const name of names) this.set.delete(name); }
  contains(name: string) { return this.set.has(name); }
  toggle(name: string, on?: boolean) { const next = on ?? !this.set.has(name); if (next) this.set.add(name); else this.set.delete(name); return next; }
}
class FakeElement extends FakeNode {
  children: FakeElement[] = [];
  attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  classList = new FakeClassList();
  style = { values: new Map<string, string>(), setProperty(name: string, value: string) { this.values.set(name, value); } };
  textContent = ''; className = ''; id = ''; type = ''; value = ''; checked = false; htmlFor = ''; title = '';
  hidden = false; disabled = false;
  min = ''; max = ''; step = ''; scrollTop = 0;
  constructor(public tagName: string) { super(); }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); if (name === 'id') this.id = String(value); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  append(...children: FakeElement[]) { for (const child of children) { child.parentElement = this; this.children.push(child); } }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this); this.parentElement = null; }
  closest(selector: string): FakeElement | null {
    for (let node: FakeElement | null = this; node; node = node.parentElement) {
      if (selector.startsWith('#') && node.id === selector.slice(1)) return node;
    }
    return null;
  }
}
const nodes = (root: FakeElement, out: FakeElement[] = []): FakeElement[] => {
  for (const child of root.children) { out.push(child); nodes(child, out); }
  return out;
};
const fire = (target: FakeElement, type: string) => {
  const event: any = { type, defaultPrevented: false, stopped: false, stopPropagation() { event.stopped = true; } };
  for (let node: FakeElement | null = target; node; node = node.parentElement) {
    for (const listener of [...node.listeners.get(type) ?? []]) listener.call(node, event);
  }
};

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe('camera comfort settings cluster', () => {
  async function setup(options: { walking?: boolean; media?: boolean } = {}) {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
    });
    const events: string[] = [];
    const win = Object.assign(new EventTarget(), {}) as EventTarget & {
      matchMedia?: (query: string) => MediaQueryList;
    };
    win.addEventListener('uplandin:camera-comfort-change', () => events.push('comfort'));
    let media = !!options.media;
    const mediaListeners = new Set<() => void>();
    if (options.media !== undefined) {
      const mq = {
        get matches() { return media; },
        addEventListener: (_type: string, listener: () => void) => { mediaListeners.add(listener); },
        removeEventListener: (_type: string, listener: () => void) => { mediaListeners.delete(listener); },
      };
      win.matchMedia = () => mq as unknown as MediaQueryList;
    }
    const setMedia = (next: boolean) => {
      media = next;
      for (const listener of [...mediaListeners]) listener();
    };
    vi.stubGlobal('window', win);
    const timers: (() => void)[] = [];
    vi.stubGlobal('setTimeout', (fn: () => void) => { timers.push(fn); return timers.length; });
    const document = {
      createElement: (tag: string) => new FakeElement(tag.toUpperCase()),
    };
    vi.stubGlobal('document', document);
    const { mountCameraComfort } = await import('../src/three/cameraComfort');
    const host = new FakeElement('DIV'); host.id = 'field-settings';
    const mount = mountCameraComfort({ id: 'comfort', showWalkingFov: options.walking !== false });
    host.append(mount.root as unknown as FakeElement);
    return { data, events, host, mount, timers, root: mount.root as unknown as FakeElement, mediaListeners, setMedia };
  }
  const byId = (root: FakeElement, id: string) => nodes(root).find(n => n.id === id)!;

  it('renders compact labelled controls, persists each choice and announces live changes', async () => {
    const f = await setup();
    expect(f.root.id).toBe('comfort');
    expect(f.root.className).toBe('camera-comfort');
    expect(f.root.getAttribute('aria-labelledby')).toBe('comfort-heading');
    expect(byId(f.root, 'comfort-heading').textContent).toBe('Camera comfort');
    const walking = byId(f.root, 'comfort-walking-fov');
    expect(walking.value).toBe('wide');
    expect(nodes(walking).map(o => o.textContent)).toEqual(['Wide · 70° (standard)', 'Trial · 63° (optional)']);
    walking.value = 'trial'; fire(walking, 'change');
    expect(f.data.get('uplandin.3d.walking-fov')).toBe('trial');
    expect(f.events).toEqual(['comfort']);
    expect(f.timers.length).toBeGreaterThan(0); // deferred scroll restore is harmless outside a scrolled pane

    const look = byId(f.root, 'comfort-mouse-look');
    const output = nodes(f.root).find(n => n.tagName === 'OUTPUT' && n.getAttribute('for') === look.id)!;
    expect(look.value).toBe('1'); expect(output.textContent).toBe('1.0×');
    look.value = '1.4'; fire(look, 'input');
    expect(f.data.get('uplandin.3d.mouse.look')).toBe('1.4');
    expect(output.textContent).toBe('1.4×');
    expect(look.getAttribute('aria-valuetext')).toBe('1.4 times');

    const invert = byId(f.root, 'comfort-invert'); invert.checked = true; fire(invert, 'change');
    expect(f.data.get('uplandin.3d.mouse.invert')).toBe('on');
    const reduced = byId(f.root, 'comfort-reduced');
    const device = byId(f.root, 'comfort-device-motion');
    expect(device.textContent).toBe('Use device setting');
    expect(device.hidden).toBe(true); expect(device.disabled).toBe(true);
    expect(reduced.checked).toBe(false);
    reduced.checked = true; fire(reduced, 'change');
    expect(f.data.get('uplandin.3d.motion')).toBe('reduce');
    expect(reduced.dataset.preference).toBe('reduce');
    expect(device.hidden).toBe(false); expect(device.disabled).toBe(false);
    expect(f.events).toEqual(['comfort', 'comfort', 'comfort', 'comfort']);
  });

  it('offers a restrained Use device setting reset after an explicit choice and follows live media again', async () => {
    const f = await setup({ media: true });
    const reduced = byId(f.root, 'comfort-reduced');
    const device = byId(f.root, 'comfort-device-motion');
    // Default follows the device query; no reset clutter is shown.
    expect(reduced.checked).toBe(true);
    expect(reduced.dataset.preference).toBe('system');
    expect(device.hidden).toBe(true); expect(device.disabled).toBe(true);

    // Explicit Off overrides a reduced device and reveals the reset.
    reduced.checked = false; fire(reduced, 'change');
    expect(f.data.get('uplandin.3d.motion')).toBe('full');
    expect(reduced.checked).toBe(false);
    expect(device.hidden).toBe(false); expect(device.disabled).toBe(false);

    // Reset returns to system; the device query applies again and live media works.
    fire(device, 'click');
    expect(f.data.get('uplandin.3d.motion')).toBe('system');
    expect(reduced.dataset.preference).toBe('system');
    expect(reduced.checked).toBe(true);
    expect(device.hidden).toBe(true); expect(device.disabled).toBe(true);
    f.setMedia(false);
    expect(reduced.checked).toBe(false);

    // Explicit On still wins when the device turns reduced off.
    reduced.checked = true; fire(reduced, 'change');
    expect(reduced.dataset.preference).toBe('reduce');
    expect(device.hidden).toBe(false);
    f.setMedia(true); f.setMedia(false);
    expect(reduced.checked).toBe(true);
    f.mount.dispose();
    expect(f.mediaListeners.size).toBe(0);
  });

  it('hydrates from saved values, allows reverting to Wide/off, and removes listeners on dispose', async () => {
    const f = await setup();
    f.data.set('uplandin.3d.walking-fov', 'trial');
    f.data.set('uplandin.3d.mouse.look', '1.7');
    f.data.set('uplandin.3d.mouse.invert', 'off');
    f.data.set('uplandin.3d.motion', 'full');
    f.mount.sync();
    expect(byId(f.root, 'comfort-walking-fov').value).toBe('trial');
    expect(byId(f.root, 'comfort-mouse-look').value).toBe('1.7');
    expect(byId(f.root, 'comfort-invert').checked).toBe(false);
    expect(byId(f.root, 'comfort-reduced').checked).toBe(false);
    // Explicit saved choice shows the reset; system would hide it again.
    const device = byId(f.root, 'comfort-device-motion');
    expect(device.hidden).toBe(false);
    const walking = byId(f.root, 'comfort-walking-fov'); walking.value = 'wide'; fire(walking, 'change');
    expect(f.data.get('uplandin.3d.walking-fov')).toBe('wide');
    f.mount.dispose();
    expect(f.host.children).toHaveLength(0);
    // The cluster's own broadcast listener is gone even though the test's spy remains.
    f.data.set('uplandin.3d.walking-fov', 'trial'); f.data.set('uplandin.3d.mouse.look', '2');
    (window as unknown as EventTarget).dispatchEvent(new Event('uplandin:camera-comfort-change'));
    expect(byId(f.root, 'comfort-walking-fov').value).toBe('wide');
    expect(byId(f.root, 'comfort-mouse-look').value).toBe('1.7');
  });

  it('omits the walking-FOV row in falconry while keeping mouse look, invert and reduced motion', async () => {
    const f = await setup({ walking: false });
    expect(byId(f.root, 'comfort-walking-fov')).toBeUndefined();
    expect(byId(f.root, 'comfort-mouse-look')).toBeDefined();
    expect(byId(f.root, 'comfort-invert')).toBeDefined();
    expect(byId(f.root, 'comfort-reduced')).toBeDefined();
    expect(nodes(f.root).find(n => n.className === 'camera-comfort-grid')!.classList.contains('single')).toBe(true);
  });
});
