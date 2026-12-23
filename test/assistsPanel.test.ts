import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOG_RANGES } from '../src/game/dogRange';
import { ASSIST_PRESETS, HUNT_ASSISTS_KEY, TRACKING_ASSISTS, presetAssists, type HuntAssists } from '../src/game/huntAssists';
import { createAssistsPanel } from '../src/three/assistsPanel';
import { huntAssists, resetHuntAssistsForTest } from '../src/three/assistsRuntime';

type Listener = (event: FakeEvent) => void;
interface FakeEvent {
  type: string;
  key?: string;
  defaultPrevented: boolean;
  preventDefault(): void;
}

let focusedElement: FakeElement | null = null;

class FakeElement {
  readonly tagName: string;
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, Listener[]>();
  className = '';
  id = '';
  title = '';
  type = '';
  disabled = false;
  tabIndex = 0;
  private text = '';

  constructor(tag: string) { this.tagName = tag.toUpperCase(); }

  get classList() {
    const classes = () => this.className.split(/\s+/).filter(Boolean);
    const write = (list: string[]) => { this.className = [...new Set(list)].join(' '); };
    return {
      contains: (name: string) => classes().includes(name),
      add: (...names: string[]) => write([...classes(), ...names]),
      remove: (...names: string[]) => write(classes().filter(name => !names.includes(name))),
      toggle: (name: string, force?: boolean) => {
        const on = force ?? !classes().includes(name);
        write(on ? [...classes(), name] : classes().filter(candidate => candidate !== name));
        return on;
      },
    };
  }

  get textContent(): string { return this.text + this.children.map(child => child.textContent).join(''); }
  set textContent(value: string) { this.text = value; this.children = []; }

  setAttribute(name: string, value: string): void { this.attributes.set(name, String(value)); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) { node.parentElement = this; this.children.push(node); }
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  focus(): void { focusedElement = this; }

  querySelector(selector: string): FakeElement | null { return this.querySelectorAll(selector)[0] ?? null; }

  querySelectorAll(selector: string): FakeElement[] {
    const attribute = /^\[data-value="([^"]+)"\]$/.exec(selector);
    const matches = (element: FakeElement): boolean => attribute
      ? element.dataset.value === attribute[1]
      : selector.startsWith('.') ? element.classList.contains(selector.slice(1))
      : selector.startsWith('#') ? element.id === selector.slice(1)
      : element.tagName === selector.toUpperCase();
    const out: FakeElement[] = [];
    const visit = (element: FakeElement) => {
      for (const child of element.children) {
        if (matches(child)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
}

const fire = (target: FakeElement, type: string, key?: string): FakeEvent => {
  const event: FakeEvent = {
    type, key, defaultPrevented: false,
    preventDefault() { event.defaultPrevented = true; },
  };
  for (const listener of [...target.listeners.get(type) ?? []]) listener(event);
  return event;
};
/** A user click: disabled buttons receive nothing, as in a browser. */
const click = (element: FakeElement) => { if (!element.disabled) fire(element, 'click'); };
/** A synthetic click: bypasses disabled filtering so the handler guard is exercised. */
const rawClick = (element: FakeElement) => fire(element, 'click');
const pressKey = (element: FakeElement, key: string) => fire(element, 'keydown', key);

const all = (root: FakeElement): FakeElement[] => {
  const out: FakeElement[] = [];
  const visit = (element: FakeElement) => {
    for (const child of element.children) { out.push(child); visit(child); }
  };
  visit(root);
  return out;
};

const radioGroup = (root: FakeElement, label: string): FakeElement => {
  const group = all(root).find(element => element.getAttribute('role') === 'radiogroup'
    && element.getAttribute('aria-label') === label);
  expect(group, label).toBeDefined();
  return group!;
};

const trackingOption = (root: FakeElement, value: keyof typeof TRACKING_ASSISTS): FakeElement => {
  const option = radioGroup(root, 'Dog tracking').children.find(button => button.dataset.value === value);
  expect(option, value).toBeDefined();
  return option!;
};

const rowHelp = (root: FakeElement, label: string): string => {
  const row = all(root).find(element => element.classList.contains('assist-row')
    && element.querySelector('.assist-row-label')?.textContent === label);
  expect(row, label).toBeDefined();
  const help = row!.querySelector('.assist-row-help');
  expect(help, label).toBeDefined();
  return help!.textContent;
};
const trackingHelp = (root: FakeElement) => rowHelp(root, 'Dog tracking');

const noteText = (root: FakeElement): string => {
  const note = all(root).find(element => element.classList.contains('assist-note'));
  expect(note).toBeDefined();
  return note!.textContent;
};

const expectOption = (option: FakeElement, active: boolean, disabled: boolean) => {
  expect(option.classList.contains('on')).toBe(active);
  expect(option.getAttribute('aria-checked')).toBe(String(active));
  expect(option.tabIndex).toBe(active ? 0 : -1);
  expect(option.disabled).toBe(disabled);
  expect(option.getAttribute('role')).toBe('radio');
  expect(option.type).toBe('button');
};

interface Fixture {
  root: FakeElement;
  data: Map<string, string>;
  writes: { key: string; value: string }[];
}

function setup(options: { earnedTier: number | null; saved?: HuntAssists }): Fixture {
  focusedElement = null;
  resetHuntAssistsForTest();
  const data = new Map<string, string>();
  if (options.saved) data.set(HUNT_ASSISTS_KEY, JSON.stringify(options.saved));
  const writes: { key: string; value: string }[] = [];
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { writes.push({ key, value }); data.set(key, value); },
  });
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
  const root = createAssistsPanel({ earnedTier: options.earnedTier, title: 'Your kit' }) as unknown as FakeElement;
  return { root, data, writes };
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetHuntAssistsForTest();
  focusedElement = null;
});

describe('assists panel dog tracking availability', () => {
  it('shows carried Bell at level 1 instead of the locked GPS + map request', () => {
    const f = setup({ earnedTier: 0 });

    // Opening the panel never rewrites the saved preference.
    expect(f.writes).toEqual([]);
    expect(f.data.has(HUNT_ASSISTS_KEY)).toBe(false);
    expect(huntAssists().tracking).toBe('gps-map');

    expectOption(trackingOption(f.root, 'bell'), true, false);
    expectOption(trackingOption(f.root, 'beeper'), false, true);
    expectOption(trackingOption(f.root, 'gps'), false, true);
    expectOption(trackingOption(f.root, 'gps-map'), false, true);

    const help = trackingHelp(f.root);
    expect(help).toContain(TRACKING_ASSISTS['gps-map'].description);
    expect(help).toContain('Not yet earned: you carry Bell.');
    expect(help).toContain('Your GPS + map preference is kept for when you earn it.');
    expect(noteText(f.root)).toBe(
      `${ASSIST_PRESETS.guided.description} You carry Bell until GPS + map is earned.`,
    );
  });

  it('ignores clicks and arrow keys on the carried option and locked tiers without writing', () => {
    const f = setup({ earnedTier: 0 });
    const bell = trackingOption(f.root, 'bell');

    click(bell);
    expect(f.writes).toEqual([]);
    expect(huntAssists().tracking).toBe('gps-map');
    expectOption(trackingOption(f.root, 'bell'), true, false);

    // Synthetic clicks bypass disabled filtering; the handler still ignores locked choices.
    rawClick(trackingOption(f.root, 'gps-map'));
    rawClick(trackingOption(f.root, 'beeper'));
    rawClick(trackingOption(f.root, 'gps'));
    expect(f.writes).toEqual([]);
    expect(huntAssists().tracking).toBe('gps-map');
    expectOption(trackingOption(f.root, 'bell'), true, false);
    expectOption(trackingOption(f.root, 'gps-map'), false, true);

    // Arrow keys only cycle through the single enabled, carried choice.
    const right = pressKey(bell, 'ArrowRight');
    expect(right.defaultPrevented).toBe(true);
    expect(focusedElement).toBe(bell);
    expect(f.writes).toEqual([]);
    expect(huntAssists().tracking).toBe('gps-map');
    expectOption(trackingOption(f.root, 'bell'), true, false);

    const left = pressKey(bell, 'ArrowLeft');
    expect(left.defaultPrevented).toBe(true);
    expect(f.writes).toEqual([]);
    expect(huntAssists().tracking).toBe('gps-map');
  });

  it('marks carried Beeper active at tier 1 and writes only a genuinely new choice', () => {
    const f = setup({ earnedTier: 1 });
    expect(f.writes).toEqual([]);

    const bell = trackingOption(f.root, 'bell');
    const beeper = trackingOption(f.root, 'beeper');
    expectOption(bell, false, false);
    expectOption(beeper, true, false);
    expectOption(trackingOption(f.root, 'gps'), false, true);
    expectOption(trackingOption(f.root, 'gps-map'), false, true);

    expect(trackingHelp(f.root)).toBe(
      `${TRACKING_ASSISTS['gps-map'].description} Not yet earned: you carry Beeper. Your GPS + map preference is kept for when you earn it.`,
    );
    expect(noteText(f.root)).toBe(
      `${ASSIST_PRESETS.guided.description} You carry Beeper until GPS + map is earned.`,
    );

    // Clicking the option already carried does not overwrite the saved request.
    click(beeper);
    expect(f.writes).toEqual([]);
    expect(huntAssists().tracking).toBe('gps-map');
    expectOption(beeper, true, false);

    // Arrow keys move only among enabled options and record a real new choice.
    const right = pressKey(beeper, 'ArrowRight');
    expect(right.defaultPrevented).toBe(true);
    expect(focusedElement).toBe(bell);
    expect(f.writes).toHaveLength(1);
    expect(JSON.parse(f.data.get(HUNT_ASSISTS_KEY)!)).toMatchObject({
      tracking: 'bell', surveyMap: true, aimRing: true, hints: true,
    });
    expect(huntAssists().tracking).toBe('bell');
    expectOption(trackingOption(f.root, 'bell'), true, false);
    expectOption(trackingOption(f.root, 'beeper'), false, false);
    // Once Bell is explicitly chosen it is carried, so the lock explanation clears.
    expect(trackingHelp(f.root)).toBe(TRACKING_ASSISTS.bell.description);
  });

  it('shows carried GPS at tier 2 while keeping the stored GPS + map request', () => {
    const f = setup({ earnedTier: 2 });
    expect(f.writes).toEqual([]);

    expectOption(trackingOption(f.root, 'bell'), false, false);
    expectOption(trackingOption(f.root, 'beeper'), false, false);
    expectOption(trackingOption(f.root, 'gps'), true, false);
    expectOption(trackingOption(f.root, 'gps-map'), false, true);

    expect(trackingHelp(f.root)).toBe(
      `${TRACKING_ASSISTS['gps-map'].description} Not yet earned: you carry GPS. Your GPS + map preference is kept for when you earn it.`,
    );
    expect(noteText(f.root)).toContain('You carry GPS until GPS + map is earned.');

    click(trackingOption(f.root, 'gps'));
    expect(f.writes).toEqual([]);
    expect(huntAssists().tracking).toBe('gps-map');
  });

  it('leaves a saved higher request untouched and uses it once the tier is earned', () => {
    const f = setup({ earnedTier: 1, saved: presetAssists('guided') });
    const saved = f.data.get(HUNT_ASSISTS_KEY);
    const beeper = trackingOption(f.root, 'beeper');
    expectOption(beeper, true, false);

    click(beeper);
    rawClick(trackingOption(f.root, 'gps-map'));
    expect(f.writes).toEqual([]);
    expect(f.data.get(HUNT_ASSISTS_KEY)).toBe(saved);

    // Earning the tier later activates the saved request without any new write.
    const unlocked = createAssistsPanel({ earnedTier: 3 }) as unknown as FakeElement;
    expect(f.writes).toEqual([]);
    expectOption(trackingOption(unlocked, 'bell'), false, false);
    expectOption(trackingOption(unlocked, 'beeper'), false, false);
    expectOption(trackingOption(unlocked, 'gps'), false, false);
    expectOption(trackingOption(unlocked, 'gps-map'), true, false);
    expect(trackingHelp(unlocked)).toBe(TRACKING_ASSISTS['gps-map'].description);
    expect(noteText(unlocked)).toBe(ASSIST_PRESETS.guided.description);
    expect(huntAssists().tracking).toBe('gps-map');
  });

  it('keeps Quick unrestricted and updates the saved choice from mouse and keyboard', () => {
    const f = setup({ earnedTier: null });
    expect(f.writes).toEqual([]);

    const bell = trackingOption(f.root, 'bell');
    const beeper = trackingOption(f.root, 'beeper');
    const gps = trackingOption(f.root, 'gps');
    const mapOption = trackingOption(f.root, 'gps-map');
    for (const option of [bell, beeper, gps, mapOption]) expect(option.disabled).toBe(false);
    expectOption(bell, false, false);
    expectOption(beeper, false, false);
    expectOption(gps, false, false);
    expectOption(mapOption, true, false);
    expect(trackingHelp(f.root)).toBe(TRACKING_ASSISTS['gps-map'].description);
    expect(noteText(f.root)).toBe(ASSIST_PRESETS.guided.description);

    click(bell);
    expect(huntAssists().tracking).toBe('bell');
    expectOption(trackingOption(f.root, 'bell'), true, false);
    expectOption(trackingOption(f.root, 'gps-map'), false, false);

    pressKey(trackingOption(f.root, 'bell'), 'ArrowRight');
    expect(huntAssists().tracking).toBe('beeper');
    expect(focusedElement).toBe(trackingOption(f.root, 'beeper'));
    expectOption(trackingOption(f.root, 'beeper'), true, false);

    pressKey(trackingOption(f.root, 'beeper'), 'ArrowRight');
    expect(huntAssists().tracking).toBe('gps');
    expect(focusedElement).toBe(trackingOption(f.root, 'gps'));
    expectOption(trackingOption(f.root, 'gps'), true, false);

    click(trackingOption(f.root, 'gps-map'));
    expect(huntAssists().tracking).toBe('gps-map');
    expectOption(trackingOption(f.root, 'gps-map'), true, false);
    expect(f.writes.map(write => JSON.parse(write.value).tracking)).toEqual(['bell', 'beeper', 'gps', 'gps-map']);
  });

  it('shows no lock copy when the requested gear is earned and preserves base copy', () => {
    const f = setup({ earnedTier: 0, saved: presetAssists('purist') });
    expect(f.writes).toEqual([]);

    expectOption(trackingOption(f.root, 'bell'), true, false);
    expectOption(trackingOption(f.root, 'beeper'), false, true);
    expectOption(trackingOption(f.root, 'gps'), false, true);
    expectOption(trackingOption(f.root, 'gps-map'), false, true);
    expect(trackingHelp(f.root)).toBe(TRACKING_ASSISTS.bell.description);
    expect(noteText(f.root)).toBe(ASSIST_PRESETS.purist.description);
    expect(f.root.textContent).not.toContain('Not yet earned');
    expect(f.root.textContent).not.toContain('preference is kept');

    // Unrelated limited gear keeps its existing help copy.
    expect(rowHelp(f.root, 'Survey map')).toBe('The property atlas from Survey (or M).');
    expect(rowHelp(f.root, 'Aiming ring')).toBe('Off: shoot off the bead on the rib.');
    expect(rowHelp(f.root, 'Control hints')).toBe('On-screen reminders and first-hunt tips.');
    expect(rowHelp(f.root, 'Dog range')).toBe(DOG_RANGES[huntAssists().dogRange].description);
  });
});
