import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageLike } from '../src/game/career';
import { resetBirdIdsForTest } from '../src/game/birds';
import { createThreeHuntSetup } from '../src/game/gameplayMode';
import { endFieldSession, type HuntState } from '../src/game/state';
import {
  SIGNATURE_HUNT_STAMP_KEY,
  type SignatureHuntStampRecord,
} from '../src/game/signatureHuntStamp';
import { renderSignatureHuntEntry, renderSignatureHuntResult } from '../src/three/signatureHuntCard';

class FakeElement {
  readonly tagName: string;
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, (() => void)[]>();
  hidden = false;
  disabled = false;
  type = '';
  title = '';
  id = '';
  className = '';
  private text = '';

  constructor(tag: string) { this.tagName = tag.toUpperCase(); }
  get classList() {
    const classes = () => this.className.split(/\s+/).filter(Boolean);
    const set = (list: string[]) => { this.className = [...new Set(list)].join(' '); };
    return {
      contains: (name: string) => classes().includes(name),
      add: (name: string) => set([...classes(), name]),
      remove: (name: string) => set(classes().filter(candidate => candidate !== name)),
      toggle: (name: string, force?: boolean) => {
        const on = force ?? !classes().includes(name);
        set(on ? [...classes(), name] : classes().filter(candidate => candidate !== name));
        return on;
      },
    };
  }
  get textContent(): string { return this.text + this.children.map(child => child.textContent).join(''); }
  set textContent(value: string) { this.text = value; this.children = []; }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
    else if (name === 'class') this.className = value;
    else if (name === 'type') this.type = value;
    else if (name === 'title') this.title = value;
    else if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
      this.dataset[key] = value;
    }
  }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  append(...nodes: FakeElement[]): void {
    for (const child of nodes) { child.parentElement = this; this.children.push(child); }
  }
  prepend(...nodes: FakeElement[]): void {
    for (const child of nodes) child.parentElement = this;
    this.children.unshift(...nodes);
  }
  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...nodes);
  }
  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  click(): void {
    if (this.disabled) return;
    for (const listener of this.listeners.get('click') ?? []) listener();
  }
  querySelector(selector: string): FakeElement | null { return this.querySelectorAll(selector)[0] ?? null; }
  querySelectorAll(selector: string): FakeElement[] {
    const wanted = selector.trim();
    const matches = (element: FakeElement): boolean => wanted.startsWith('.')
      ? element.classList.contains(wanted.slice(1))
      : wanted.startsWith('#') ? element.id === wanted.slice(1) : element.tagName === wanted.toUpperCase();
    const out: FakeElement[] = [];
    const visit = (element: FakeElement) => {
      for (const child of element.children) { if (matches(child)) out.push(child); visit(child); }
    };
    visit(this);
    return out;
  }
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  const writes: { key: string; value: string }[] = [];
  const storage: StorageLike = {
    getItem: key => data[key] ?? null,
    setItem: (key, value) => { writes.push({ key, value }); data[key] = value; },
    removeItem: key => { delete data[key]; },
  };
  return { data, writes, storage };
}

function cardHunt(stage: (hunt: HuntState) => void): HuntState {
  resetBirdIdsForTest();
  const hunt = createThreeHuntSetup('?play=quick&card=home-place', () => { throw new Error('card used caller rng'); }, null).hunt;
  stage(hunt);
  expect(endFieldSession(hunt, { abandonDowned: true })).toBe(true);
  return hunt;
}

function cleanHunt(): HuntState {
  return cardHunt(hunt => {
    for (const bird of hunt.birds.filter(candidate => candidate.sex === 'rooster' && candidate.state === 'hidden').slice(0, 3)) {
      bird.state = 'retrieved';
    }
  });
}

function shortHunt(): HuntState {
  return cardHunt(hunt => {
    for (const bird of hunt.birds.filter(candidate => candidate.sex === 'rooster' && candidate.state === 'hidden').slice(0, 2)) {
      bird.state = 'retrieved';
    }
  });
}

function blemishedHunt(): HuntState {
  return cardHunt(hunt => {
    hunt.birds.find(bird => bird.sex === 'hen' && bird.state === 'hidden')!.state = 'retrieved';
    for (const bird of hunt.birds.filter(candidate => candidate.sex === 'rooster' && candidate.state === 'hidden').slice(0, 3)) {
      bird.state = 'retrieved';
    }
  });
}

const element = (root: FakeElement | HTMLElement, selector: string): FakeElement => {
  const found = (root as FakeElement).querySelector(selector);
  expect(found, selector).not.toBeNull();
  return found!;
};

afterEach(() => vi.unstubAllGlobals());

describe('featured hunt card rendering', () => {
  it('renders the prep entry as one native link and shows earned clean stamps', () => {
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
    const empty = memoryStorage();
    const slot = new FakeElement('div');
    slot.hidden = true;
    renderSignatureHuntEntry(slot as unknown as HTMLElement, { active: true, storage: empty.storage });
    expect(slot.hidden).toBe(false);
    expect(slot.children).toHaveLength(1);
    const link = slot.children[0];
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('./index3d.html?play=quick&card=home-place&seed=3520&tod=morning&assists=seasoned&range=medium');
    expect(link.dataset.signatureHunt).toBe('home-place');
    expect(link.dataset.stamp).toBe('none');
    expect(element(slot, '.sh-entry-kicker').textContent).toBe('Featured hunt');
    expect(element(slot, '.sh-entry-title').textContent).toBe('The Home Place');
    expect(element(slot, '.sh-entry-where').textContent).toBe('Cattail Coverts · West Track');
    expect(element(slot, '.sh-entry-mark').textContent).toBe('3 roosters');
    expect(element(slot, '.sh-entry-stampcopy').textContent).toBe('No clean stamp yet');
    expect(element(slot, '.sh-entry-go').textContent).toBe('Hunt the card ↗');
    const facts = element(slot, '.sh-entry-facts').textContent;
    for (const fact of ['DogGSP · Lv 4', 'Gun870 pump', 'KitSeasoned · Medium', 'DayNov · frost morning']) {
      expect(facts).toContain(fact);
    }

    const stamped = memoryStorage({
      [SIGNATURE_HUNT_STAMP_KEY]: JSON.stringify({ version: 1, cards: { 'home-place': { cleanLimits: 2, bestSeconds: 213 } } }),
    });
    renderSignatureHuntEntry(slot as unknown as HTMLElement, { active: true, storage: stamped.storage });
    expect(slot.children[0].dataset.stamp).toBe('clean');
    expect(element(slot, '.sh-entry-mark').textContent).toBe('Clean limit');
    expect(element(slot, '.sh-entry-mark').classList.contains('is-clean')).toBe(true);
    expect(element(slot, '.sh-entry-stampcopy').textContent).toBe('Best clean 3:33 · 2 clean limits');

    renderSignatureHuntEntry(slot as unknown as HTMLElement, { active: false, storage: stamped.storage });
    expect(slot.hidden).toBe(true);
    expect(slot.children).toHaveLength(0);
  });

  it('renders a clean-limit result with seal and stamp, and repeated renders do not write twice', () => {
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
    const storage = memoryStorage();
    const container = new FakeElement('div');
    const hunt = cleanHunt();
    const result = renderSignatureHuntResult(container as unknown as HTMLElement, {
      cardId: 'home-place', hunt, seconds: 212.6, storage: storage.storage,
    })!;
    expect(result).not.toBeNull();
    expect(result.dataset.signatureResult).toBe('home-place');
    expect(result.dataset.verdict).toBe('clean-limit');
    expect(result.dataset.clean).toBe('true');
    expect(result.dataset.persisted).toBe('true');
    expect(result.classList.contains('sh-result')).toBe(true);
    expect(result.classList.contains('is-clean-limit')).toBe(true);
    expect(element(result, '.sh-result-kicker').textContent).toBe('Featured hunt · The Home Place');
    expect(element(result, '.sh-result-title').textContent).toBe('A clean limit.');
    expect(element(result, '.sh-result-counts').textContent).toBe('3 of 3 roosters brought to hand');
    expect(element(result, '.sh-result-breakdown').textContent).toBe('Hens 0 · Over limit 0 · Lost 0 · Unsafe shots 0');
    expect(result.querySelectorAll('.sh-seal')).toHaveLength(1);
    expect(element(result, '.sh-stamp-line').textContent).toBe('Best clean 3:33 · 1 clean limit');
    expect(element(result, '.sh-stamp-note').textContent).toContain('Saved in this browser profile');
    expect(result.querySelectorAll('.sh-retry')).toHaveLength(0);
    expect(result.querySelectorAll('.sh-result-existing')).toHaveLength(0);
    expect(storage.writes).toHaveLength(1);
    expect(JSON.parse(storage.data[SIGNATURE_HUNT_STAMP_KEY]) as SignatureHuntStampRecord)
      .toEqual({ version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 213 } } });

    const repeated = renderSignatureHuntResult(container as unknown as HTMLElement, {
      cardId: 'home-place', hunt, seconds: 212.6, storage: storage.storage,
    });
    expect(repeated).toBe(result);
    expect(container.children).toHaveLength(1);
    expect(storage.writes).toHaveLength(1);
    expect(renderSignatureHuntResult(new FakeElement('div') as unknown as HTMLElement, {
      cardId: 'gone', hunt, seconds: 212.6, storage: storage.storage,
    })).toBeNull();
  });

  it('keeps the clean stamp and retry control visible when storage denies the write', () => {
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
    const data: Record<string, string> = {};
    let denied = true;
    let successfulWrites = 0;
    const storage: StorageLike = {
      getItem: key => data[key] ?? null,
      setItem: (key, value) => {
        if (denied) throw new Error('storage denied');
        successfulWrites++;
        data[key] = value;
      },
      removeItem: key => { delete data[key]; },
    };
    const hunt = cleanHunt();
    const container = new FakeElement('div');
    const result = renderSignatureHuntResult(container as unknown as HTMLElement, {
      cardId: 'home-place', hunt, seconds: 222, storage,
    })!;
    expect(result.dataset.verdict).toBe('clean-limit');
    expect(result.dataset.clean).toBe('true');
    expect(result.dataset.persisted).toBe('false');
    expect(result.querySelectorAll('.sh-seal')).toHaveLength(1);
    expect(element(result, '.sh-stamp-line').textContent).toBe('Best clean 3:42 · 1 clean limit');
    const note = element(result, '.sh-stamp-note');
    expect(note.classList.contains('is-warning')).toBe(true);
    expect(note.textContent).toContain('kept for this visit only');
    const retry = element(result, '.sh-retry');
    expect(retry.textContent).toBe('Try saving stamp');
    expect(retry.hidden).toBe(false);
    expect(successfulWrites).toBe(0);
    expect(data[SIGNATURE_HUNT_STAMP_KEY]).toBeUndefined();

    retry.click();
    expect(result.dataset.persisted).toBe('false');
    expect(note.textContent).toBe('Still not saved. Allow site storage for this page, then try again.');
    expect(retry.hidden).toBe(false);
    expect(successfulWrites).toBe(0);

    denied = false;
    retry.click();
    expect(result.dataset.persisted).toBe('true');
    expect(note.classList.contains('is-warning')).toBe(false);
    expect(note.textContent).toContain('Saved in this browser profile');
    expect(retry.hidden).toBe(true);
    expect(successfulWrites).toBe(1);
    expect(JSON.parse(data[SIGNATURE_HUNT_STAMP_KEY]) as SignatureHuntStampRecord)
      .toEqual({ version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 222 } } });
  });

  it('renders blemished and short-bag outcomes without awarding a stamp', () => {
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
    const existing = memoryStorage({
      [SIGNATURE_HUNT_STAMP_KEY]: JSON.stringify({ version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 205 } } }),
    });
    const blemished = blemishedHunt();
    const blemishedResult = renderSignatureHuntResult(new FakeElement('div') as unknown as HTMLElement, {
      cardId: 'home-place', hunt: blemished, seconds: 100, storage: existing.storage,
    })!;
    expect(blemishedResult.dataset.verdict).toBe('blemished-limit');
    expect(blemishedResult.dataset.clean).toBe('false');
    expect(blemishedResult.dataset.persisted).toBe('true');
    expect(element(blemishedResult, '.sh-result-title').textContent).toBe('A limit with a mark.');
    expect(element(blemishedResult, '.sh-blemishes').textContent).toBe('Protected hen downed');
    expect(element(blemishedResult, '.sh-result-existing').textContent).toBe('Best clean stamp stands at 3:25 · 1 clean limit.');
    expect(element(blemishedResult, '.sh-result-open').textContent).toBe('This run did not change your clean stamp.');
    expect(blemishedResult.querySelectorAll('.sh-seal')).toHaveLength(0);
    expect(blemishedResult.querySelectorAll('.sh-result-stamp')).toHaveLength(0);
    expect(existing.writes).toHaveLength(0);

    const empty = memoryStorage();
    const short = shortHunt();
    const shortResult = renderSignatureHuntResult(new FakeElement('div') as unknown as HTMLElement, {
      cardId: 'home-place', hunt: short, seconds: 100, storage: empty.storage,
    })!;
    expect(shortResult.dataset.verdict).toBe('short-bag');
    expect(shortResult.dataset.clean).toBe('false');
    expect(shortResult.dataset.persisted).toBe('false');
    expect(element(shortResult, '.sh-result-title').textContent).toBe('The limit is still out there.');
    expect(element(shortResult, '.sh-result-counts').textContent).toBe('2 of 3 roosters brought to hand');
    expect(element(shortResult, '.sh-result-existing').textContent).toBe('No clean stamp yet.');
    expect(element(shortResult, '.sh-result-open').textContent).toBe('This run did not change your clean stamp.');
    expect(shortResult.querySelectorAll('.sh-seal')).toHaveLength(0);
    expect(empty.writes).toHaveLength(0);
    expect(empty.data[SIGNATURE_HUNT_STAMP_KEY]).toBeUndefined();
  });
});
