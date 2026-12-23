import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { addDogToKennel, emptyCareer, loadCareer, saveCareer, setHomeRegion, type Career, type StorageLike } from '../src/game/career';
import { buildDogRecord } from '../src/game/dogRecord';
import type { CareerJournalEntry } from '../src/game/huntJournal';
import { applySaveDetailed, exportSaveResult, parseSave } from '../src/game/saveFile';
import { smallPrintDownload } from '../src/three/printDownload';
import { dogGroundHref, renderDogRecordEntry, renderDogRecordSections } from '../src/three/dogRecordView';

afterEach(() => vi.unstubAllGlobals());

const PRINT_WEBP = `data:image/webp;base64,${'A'.repeat(400)}`;
const PRINT_JPEG = `data:image/jpeg;base64,${'B'.repeat(400)}`;

const journalEntry = (huntNumber: number, change: Partial<CareerJournalEntry> = {}): CareerJournalEntry => ({
  huntNumber, id: `hunt-${huntNumber}`, areaId: 'quail-fields', date: { season: 1, week: 9 },
  retrieved: 1, downed: 1, escaped: 1, pointFlushes: 1, doubles: 0, henDowns: 0, hunterXp: 2,
  dogs: [{ name: 'Maggie', breedId: 'english-setter' }],
  ...change,
});

function memory(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: key => data[key] ?? null,
    setItem: (key, value) => { data[key] = value; },
    removeItem: key => { delete data[key]; },
  };
}

function familyCareer(): Career {
  const lead = addDogToKennel(setHomeRegion(emptyCareer(), 'southern-plains'), 'Maggie', 'english-setter', 'orange-belton');
  const mate = addDogToKennel(lead.career, 'Boone', 'gsp');
  return {
    ...mate.career,
    hunts: 4, date: { season: 2, week: 5 }, activeDogId: lead.dog.id, braceDogId: mate.dog.id,
    kennel: [
      {
        ...lead.dog,
        firstPoint: { huntNumber: 1, areaId: 'quail-fields', season: 1 },
        lifetime: { hunts: 4, points: 11, retrieves: 5 },
        training: { season: 2, week: 3, skillXp: 8, dogXp: 4, sessions: 2, sessionIds: ['s1', 's2'] },
      },
      {
        ...mate.dog,
        firstPoint: { huntNumber: 2, areaId: 'pheasant-coverts', season: 1 },
        lifetime: { hunts: 3, points: 7, retrieves: 2 },
      },
    ],
    recentHunts: [
      journalEntry(4, {
        areaId: 'sharptail-prairie', date: { season: 2, week: 4 },
        dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'Relocated 1 running bird to a fresh point.' }],
        story: 'At the west draw on a clear, breezy morning, Maggie relocated a running bird and held it until you walked in; one sharptail went down and came to hand.',
        next: 'Work the same draw again and let Maggie set the next point.',
      }),
      journalEntry(3, {
        areaId: 'pheasant-coverts', date: { season: 2, week: 2 },
        dogs: [
          { name: 'Maggie', breedId: 'english-setter', note: 'Handled its points cleanly.' },
          { name: 'Boone', breedId: 'gsp', note: 'Backed its bracemate’s point once.' },
        ],
        story: 'At the cattail edge on a frosty morning, Maggie and Boone each held a point; two roosters went up, one came to hand.',
      }),
      journalEntry(2, {
        areaId: 'pheasant-coverts', date: { season: 1, week: 20 },
        dogs: [
          { name: 'Maggie', breedId: 'english-setter', note: 'A steady day’s work.' },
          { name: 'Boone', breedId: 'gsp', note: 'A steady day’s work.', milestone: 'first-point' },
        ],
        story: 'At the cattail edge on a cold morning, Boone’s first point came at the edge of the cover; one rooster went up and came to hand.',
      }),
      journalEntry(1, {
        areaId: 'quail-fields', date: { season: 1, week: 9 },
        dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'Handled its points cleanly.', milestone: 'first-point' }],
        story: "Maggie's first point came at South Gate on a frosty, breezy morning: three bobwhite went up, one shot, two birds brought to hand.",
      }),
    ],
  };
}

class FakeElement {
  readonly tagName: string;
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  hidden = false;
  disabled = false;
  type = '';
  title = '';
  id = '';
  className = '';
  href = '';
  src = '';
  alt = '';
  loading = '';
  decoding = '';
  download = '';
  tabIndex = 0;
  private text = '';
  constructor(tag: string) { this.tagName = tag.toUpperCase(); }
  get textContent(): string { return this.text + this.children.map(child => child.textContent).join(''); }
  set textContent(value: string) { this.text = value; this.children = []; }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
    else if (name === 'class') this.className = value;
  }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  append(...nodes: FakeElement[]): void { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  addEventListener(): void {}
}

function all(root: FakeElement): FakeElement[] {
  const out: FakeElement[] = [];
  const visit = (element: FakeElement) => { for (const child of element.children) { out.push(child); visit(child); } };
  visit(root);
  return out;
}
const classed = (root: FakeElement, name: string) => all(root).filter(el => el.className.split(/\s+/).includes(name));
const links = (root: FakeElement) => all(root).filter(el => el.tagName === 'A');

describe('derived per-dog field record', () => {
  it('reads a dog-owned first point, solo/brace days, grounds, training and field-note memory', () => {
    const career = familyCareer();
    const record = buildDogRecord(career, 'dog-1');
    expect(record).toMatchObject({
      dogId: 'dog-1', name: 'Maggie', breedName: 'English Setter',
      status: 'lead', statusLabel: 'Lead dog', working: true,
      enteredSeason: 1, firstPointState: 'recorded',
      lifetime: { hunts: 4, points: 11, retrieves: 5 },
      training: { season: 2, week: 3, sessions: 2, skillXp: 8, dogXp: 4 },
      soloDays: 2,
    });
    expect(record.firstPoint).toMatchObject({
      huntNumber: 1, areaId: 'quail-fields', areaName: 'Quail Fields', season: 1,
      dateLabel: 'season 1 · early November',
    });
    expect(record.firstPoint?.day?.milestone).toBe('first-point');
    expect(record.firstPoint?.day?.story).toContain("Maggie's first point came at South Gate");
    expect(record.days.map(day => day.huntNumber)).toEqual([4, 3, 2, 1]);
    expect(record.days.find(day => day.huntNumber === 4)).toMatchObject({
      areaName: 'Sharptail Prairie', solo: true, partner: null,
      note: 'Relocated 1 running bird to a fresh point.',
    });
    expect(record.days.find(day => day.huntNumber === 3)).toMatchObject({
      areaName: 'Cattail Coverts', solo: false,
      partner: { name: 'Boone', breedId: 'gsp', breedName: 'German Shorthaired Pointer' },
      note: 'Handled its points cleanly.',
    });
    expect(record.memory?.huntNumber).toBe(1);
    expect(record.places.find(place => place.areaId === 'quail-fields')).toMatchObject({ recentDays: 1, firstPoint: true });
    expect(record.places.find(place => place.areaId === 'pheasant-coverts')).toMatchObject({ recentDays: 2, firstPoint: false });
    expect(record.bracemates).toEqual([{ name: 'Boone', breedId: 'gsp', breedName: 'German Shorthaired Pointer', days: 2 }]);
    expect(record.scope).toEqual({
      journalEntries: 4, matchedEntries: 4, omittedOlderHunts: 0,
      formerName: null, nameCollision: false, ambiguousEntries: 0, lifetimeNote: 'recorded',
    });

    const partner = buildDogRecord(career, 'dog-2');
    expect(partner).toMatchObject({ name: 'Boone', status: 'bracemate', statusLabel: 'Bracemate', soloDays: 0, firstPointState: 'recorded' });
    expect(partner.firstPoint).toMatchObject({ huntNumber: 2, areaId: 'pheasant-coverts', areaName: 'Cattail Coverts' });
    expect(partner.memory?.huntNumber).toBe(2);
    expect(partner.days.map(day => day.huntNumber)).toEqual([3, 2]);
    expect(partner.days[0].partner?.name).toBe('Maggie');
    expect(partner.bracemates).toMatchObject([{ name: 'Maggie', days: 2 }]);
  });

  it('recovers a former name only from a unique documented first point', () => {
    const added = addDogToKennel(emptyCareer(), 'Maggie', 'english-setter');
    const career: Career = {
      ...added.career,
      hunts: 3, date: { season: 1, week: 22 },
      kennel: [{
        ...added.dog, firstPoint: { huntNumber: 1, areaId: 'quail-fields', season: 1 },
        lifetime: { hunts: 3, points: 4, retrieves: 1 },
      }],
      recentHunts: [
        journalEntry(3, { date: { season: 1, week: 21 }, dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'Handled its points cleanly.' }] }),
        journalEntry(2, { date: { season: 1, week: 14 }, dogs: [{ name: 'Pup', breedId: 'english-setter', note: 'A steady day’s work.' }] }),
        journalEntry(1, {
          date: { season: 1, week: 9 },
          dogs: [{ name: 'Pup', breedId: 'english-setter', note: 'Handled its points cleanly.', milestone: 'first-point' }],
          story: "Pup's first point came at South Gate on a frosty, breezy morning.",
        }),
      ],
    };
    const record = buildDogRecord(career, added.dog.id);
    expect(record.name).toBe('Maggie');
    expect(record.days.map(day => day.huntNumber)).toEqual([3, 2, 1]);
    expect(record.memory?.story).toContain("Pup's first point");
    expect(record.firstPoint?.day?.huntNumber).toBe(1);
    expect(record.scope.formerName).toBe('Pup');
    expect(buildDogRecord(career, added.dog.id)).toEqual(record);

    // Two dogs with the same first-point day and breed make the old name ambiguous.
    const lead = addDogToKennel(emptyCareer(), 'Maggie', 'english-setter');
    const mate = addDogToKennel(lead.career, 'Boone', 'english-setter');
    const brace: Career = {
      ...mate.career,
      hunts: 1, date: { season: 1, week: 10 },
      kennel: [
        { ...lead.dog, name: 'Maggie', firstPoint: { huntNumber: 1, areaId: 'quail-fields', season: 1 }, lifetime: { hunts: 1, points: 2, retrieves: 1 } },
        { ...mate.dog, name: 'Boone', firstPoint: { huntNumber: 1, areaId: 'quail-fields', season: 1 }, lifetime: { hunts: 1, points: 1, retrieves: 0 } },
      ],
      recentHunts: [journalEntry(1, {
        dogs: [
          { name: 'Old Lead', breedId: 'english-setter', milestone: 'first-point' },
          { name: 'Old Mate', breedId: 'english-setter', milestone: 'first-point' },
        ],
      })],
    };
    const first = buildDogRecord(brace, lead.dog.id), second = buildDogRecord(brace, mate.dog.id);
    expect(first.firstPoint).toMatchObject({ huntNumber: 1, areaName: 'Quail Fields' });
    expect(second.firstPoint).toMatchObject({ huntNumber: 1, areaName: 'Quail Fields' });
    expect(first.days).toEqual([]);
    expect(second.days).toEqual([]);
    expect(first.scope.formerName).toBeNull();
    expect(second.scope.formerName).toBeNull();
  });

  it('never attributes duplicate names, wrong breeds or generic hunter totals to a dog', () => {
    const first = addDogToKennel(emptyCareer(), 'Sage', 'gsp');
    const second = addDogToKennel(first.career, 'Sage', 'gsp');
    const duplicate: Career = {
      ...second.career, hunts: 3, downed: 40, escaped: 50,
      areas: { 'quail-fields': { hunts: 3, downed: 40, escaped: 50, best: 20 } },
      recentHunts: [
        journalEntry(3, { dogs: [{ name: 'Sage', breedId: 'gsp', note: 'Handled its points cleanly.' }] }),
        journalEntry(2, { dogs: [{ name: 'Sage', breedId: 'english-setter', note: 'Wrong breed.' }] }),
      ],
    };
    const one = buildDogRecord(duplicate, first.dog.id), two = buildDogRecord(duplicate, second.dog.id);
    expect(one.days).toEqual([]);
    expect(two.days).toEqual([]);
    expect(one.memory).toBeNull();
    expect(one.scope.nameCollision).toBe(true);
    expect(one.scope.matchedEntries).toBe(0);
    expect(one.scope.ambiguousEntries).toBe(1);
    expect(one.places).toEqual([]);

    const career = familyCareer();
    const original = buildDogRecord(career, 'dog-1');
    const noisy: Career = {
      ...career, downed: 999, escaped: 888,
      areas: { 'quail-fields': { hunts: 99, downed: 999, escaped: 888, best: 999 } },
    };
    expect(buildDogRecord(noisy, 'dog-1')).toEqual(original);
    // More career hunts only describe the bounded journal; they never add dog facts.
    const older = buildDogRecord({ ...career, hunts: 40 }, 'dog-1');
    expect(older.days).toEqual(original.days);
    expect(older.lifetime).toEqual(original.lifetime);
    expect(older.scope.omittedOlderHunts).toBe(36);
  });

  it('does not fabricate firsts, hunts or training for fresh, training-only and legacy dogs', () => {
    const freshCareer = addDogToKennel(emptyCareer(), 'Pip', 'gsp').career;
    const fresh = buildDogRecord(freshCareer, 'dog-1');
    expect(fresh).toMatchObject({
      firstPointState: 'ahead', lifetime: null, days: [], memory: null, places: [], training: null,
      status: 'lead', scope: { lifetimeNote: 'empty', matchedEntries: 0, journalEntries: 0 },
    });
    expect(fresh.firstPoint).toBeNull();

    const trainingOnly: Career = {
      ...freshCareer, hunts: 1,
      kennel: [{
        ...freshCareer.kennel[0], xp: 4,
        lifetime: { hunts: 0, points: 0, retrieves: 0 },
        training: { season: 1, week: 0, skillXp: 2, dogXp: 4, sessions: 1, sessionIds: ['session-1'] },
      }],
    };
    const trained = buildDogRecord(trainingOnly, 'dog-1');
    expect(trained.firstPointState).toBe('ahead');
    expect(trained.lifetime).toEqual({ hunts: 0, points: 0, retrieves: 0 });
    expect(trained.training).toMatchObject({ season: 1, week: 0, sessions: 1 });
    expect(trained.days).toEqual([]);

    const legacy: Career = {
      ...freshCareer,
      kennel: [{ ...freshCareer.kennel[0], xp: 140, level: 6 }],
    };
    const old = buildDogRecord(legacy, 'dog-1');
    expect(old.firstPointState).toBe('predates-record');
    expect(old.lifetime).toBeNull();
    expect(old.scope.lifetimeNote).toBe('unrecorded');
    expect(old.firstPoint).toBeNull();
    expect(old.places).toEqual([]);

    const withFirstOnly: Career = {
      ...freshCareer,
      kennel: [{ ...freshCareer.kennel[0], firstPoint: { huntNumber: 7, areaId: 'quail-fields', season: 3 } }],
    };
    const only = buildDogRecord(withFirstOnly, 'dog-1');
    expect(only.firstPoint).toMatchObject({ huntNumber: 7, areaId: 'quail-fields', areaName: 'Quail Fields', season: 3, dateLabel: null, day: null });
    expect(only.places).toEqual([{ areaId: 'quail-fields', areaName: 'Quail Fields', knownArea: true, recentDays: 0, firstPoint: true, mostRecentHunt: 7 }]);
  });

  it('keeps retired dogs on the porch and survives save, reload and import', () => {
    const career = familyCareer();
    const retired: Career = {
      ...career, date: { season: 10, week: 0 }, activeDogId: null, braceDogId: null,
      kennel: career.kennel.map((dog, index) => index === 0
        ? { ...dog, bornSeason: 1, lastSeason: 9, retiredSeason: 9 } : dog),
      recentHunts: career.recentHunts!.map((entry, index) => index === 0 ? { ...entry, photo: PRINT_WEBP } : entry),
    };
    const record = buildDogRecord(retired, 'dog-1');
    expect(record).toMatchObject({ status: 'retired', statusLabel: 'On the porch', working: false, retiredSeason: 9, retiredSeasons: 9 });
    expect(record.days.map(day => day.huntNumber)).toEqual([4, 3, 2, 1]);
    expect(record.days[0].photo).toBe(PRINT_WEBP);

    const store = memory();
    // Save locally, reload, export, parse and import into a second browser store.
    expect(saveCareer(retired, store)).toBe(true);
    const reloaded = loadCareer(store);
    const original = buildDogRecord(reloaded, 'dog-1');
    expect(original).toEqual(record);
    const exported = exportSaveResult(store, new Date('2026-12-21T00:00:00Z'));
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const parsed = parseSave(JSON.stringify(exported.save));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const importedStore = memory();
    const applied = applySaveDetailed(parsed.save, importedStore);
    expect(applied.ok).toBe(true);
    const imported = buildDogRecord(loadCareer(importedStore), 'dog-1');
    expect(imported).toEqual(original);
    expect(imported.days[0].photo).toBe(PRINT_WEBP);
  });
});

describe('saved tailgate prints', () => {
  function photoCareer(withDuplicate = false): Career {
    const career = familyCareer();
    return {
      ...career,
      recentHunts: career.recentHunts!.map(entry => {
        if (entry.huntNumber === 1) return { ...entry, photo: PRINT_WEBP };
        if (entry.huntNumber === 4) return {
          ...entry, retrieved: 0, downed: 0, pointFlushes: 0, photo: withDuplicate ? PRINT_WEBP : PRINT_JPEG,
          note: 'No points today. Walk it into fresh cover and give it time.',
          story: 'At the west draw on a clear, breezy morning, no bird came to hand; Maggie worked the cover clean.',
        };
        if (entry.huntNumber === 3) return { ...entry, photo: withDuplicate ? PRINT_WEBP : 'data:image/gif;base64,AAAA' };
        if (entry.huntNumber === 2) return entry;
        return entry;
      }),
    };
  }
  function withFakeDocument(): void {
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
  }

  it('derives the real extension, safe filename and offline link details for saved prints', () => {
    expect(smallPrintDownload(PRINT_WEBP, { dogName: "Maggie O'Neil", areaId: 'quail-fields', huntNumber: 4 })).toEqual({
      href: PRINT_WEBP, fileName: 'uplandin-maggie-o-neil-quail-fields-hunt-4.webp',
      mime: 'image/webp', extension: 'webp',
    });
    expect(smallPrintDownload(PRINT_JPEG, { dogName: 'Maggie', areaId: 'quail-fields', huntNumber: 4 })).toMatchObject({
      fileName: 'uplandin-maggie-quail-fields-hunt-4.jpg', mime: 'image/jpeg', extension: 'jpg',
    });
    const png = `data:image/png;base64,${'C'.repeat(20)}`;
    expect(smallPrintDownload(png, { areaId: 'quail-fields', huntNumber: 0 })).toMatchObject({
      fileName: 'uplandin-quail-fields-hunt-0.png', mime: 'image/png', extension: 'png',
    });
    expect(smallPrintDownload(PRINT_WEBP)?.fileName).toBe('uplandin-tailgate-print.webp');
    const hostile = smallPrintDownload(PRINT_WEBP, { dogName: '../../Maggie', areaId: 'quail fields/../x', huntNumber: -1 });
    expect(hostile?.fileName).toBe('uplandin-maggie-quail-fields-x.webp');
    expect(hostile?.fileName).not.toMatch(/[/\\]|\.\./);
    for (const value of [null, undefined, '', 'javascript:alert(1)', 'https://example.com/print.webp',
      'data:image/gif;base64,AAAA', 'data:image/webp;base64,AA AA', `data:image/webp;base64,${'A'.repeat(60_001)}`, 42]) {
      expect(smallPrintDownload(value, { dogName: 'Maggie', areaId: 'quail-fields', huntNumber: 1 })).toBeNull();
    }
  });

  it('shows one saved print in the memory card, a thumbnail for another day, and no duplicate or bad prints', () => {
    withFakeDocument();
    const raw = photoCareer();
    const derived = buildDogRecord(raw, 'dog-1');
    expect(derived.days.find(day => day.huntNumber === 4)?.photo).toBe(PRINT_JPEG);
    expect(derived.days.find(day => day.huntNumber === 3)?.photo).toBeNull();
    expect(derived.days.find(day => day.huntNumber === 2)?.photo).toBeNull();
    const sections = renderDogRecordSections(raw, 'dog-1') as unknown as FakeElement[];
    const images = all(sections[1]).filter(el => el.tagName === 'IMG');
    const saves = all(sections[1]).filter(el => el.className.split(/\s+/).includes('dog-record-print-save'));
    expect(images).toHaveLength(2);
    expect(saves).toHaveLength(2);
    expect(images[0].src).toBe(PRINT_WEBP);
    expect(images[0].alt).toBe("Small tailgate print from Maggie's Quail Fields outing, season 1 · early November, hunt 1");
    expect(saves[0]).toMatchObject({ href: PRINT_WEBP, download: 'uplandin-maggie-quail-fields-hunt-1.webp', textContent: 'Save print' });
    expect(saves[0].getAttribute('aria-label')).toBe('Save small tailgate print from Quail Fields, hunt 1');
    expect(images[1].src).toBe(PRINT_JPEG);
    expect(images[1].alt).toContain("Maggie's Sharptail Prairie outing");
    expect(saves[1].href).toBe(PRINT_JPEG);
    expect(saves[1].download).toBe('uplandin-maggie-sharptail-prairie-hunt-4.jpg');
    // Hunt 4 had no birds in the bag; its print is still kept. Hunt 3's malformed
    // image was dropped by the journal sanitizer and Hunt 2 kept no print.
    expect(classed(sections[1], 'dog-record-memory')[0].className).toContain('has-print');
    expect(classed(sections[1], 'dog-record-day').filter(el => el.className.includes('has-print'))).toHaveLength(1);
    expect(all(sections[1]).filter(el => el.tagName === 'IMG' && el.src === PRINT_WEBP)).toHaveLength(1);

    const duplicate = renderDogRecordSections(photoCareer(true), 'dog-1') as unknown as FakeElement[];
    expect(all(duplicate[1]).filter(el => el.tagName === 'IMG')).toHaveLength(1);
    expect(all(duplicate[1]).filter(el => el.className.split(/\s+/).includes('dog-record-print-save'))).toHaveLength(1);
    expect(all(duplicate[1]).filter(el => el.tagName === 'IMG')[0].src).toBe(PRINT_WEBP);
  });

  it('keeps old prints that fell outside the journal photo window absent rather than inventing images', () => {
    const career = familyCareer();
    const recent = Array.from({ length: 14 }, (_, index) => journalEntry(14 - index, {
      date: { season: 1, week: 9 }, photo: PRINT_WEBP,
      dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'A steady day’s work.' }],
    }));
    const old: Career = { ...career, hunts: 14, recentHunts: recent };
    const record = buildDogRecord(old, 'dog-1');
    expect(record.days.find(day => day.huntNumber === 3)?.photo).toBe(PRINT_WEBP);
    expect(record.days.find(day => day.huntNumber === 2)?.photo).toBeNull();
    expect(record.days.find(day => day.huntNumber === 1)?.photo).toBeNull();
    withFakeDocument();
    const sections = renderDogRecordSections(old, 'dog-1') as unknown as FakeElement[];
    expect(all(sections[1]).filter(el => el.tagName === 'IMG').every(el => el.src === PRINT_WEBP)).toBe(true);
    expect(all(sections[0]).filter(el => el.tagName === 'IMG')).toEqual([]);
  });

  it('shares the safe download with the Field journal print and keeps full-resolution live downloads unchanged', () => {
    const root = resolve(__dirname, '..');
    const journal = readFileSync(resolve(root, 'src/three/huntJournalView.ts'), 'utf8');
    const journalCss = readFileSync(resolve(root, 'src/three/huntJournal.css'), 'utf8');
    const live = readFileSync(resolve(root, 'src/three/tailgatePhotoView.ts'), 'utf8');
    expect(journal).toContain('smallPrintDownload(entry.photo, { areaId: entry.areaId, huntNumber: entry.huntNumber })');
    expect(journal).toContain("save.textContent = 'Save print'");
    expect(journal).toContain('save.download = print.fileName');
    expect(journalCss).toContain('#hunt-journal .hunt-journal-save');
    expect(live).toContain("link.href = full; link.download = fileName;");
    expect(live).not.toContain('smallPrintDownload');
  });
});

describe('Kennel field record presentation', () => {
  function withFakeDocument(): void {
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
  }

  it('renders a life page and a field-note page with named-dog ground links', () => {
    withFakeDocument();
    const career = familyCareer();
    const sections = renderDogRecordSections(career, 'dog-1') as unknown as FakeElement[];
    expect(sections).toHaveLength(2);
    expect(sections.map(section => section.dataset.dogRecord)).toEqual(['summary', 'days']);
    expect(sections[0].textContent).not.toContain("Maggie's story so far");
    expect(sections[0].textContent).toContain('Joined the kennel');
    expect(sections[0].textContent).toContain('First point');
    expect(sections[0].textContent).toContain('Quail Fields · Hunt 1');
    expect(all(sections[0]).filter(el => el.tagName === 'DT').map(el => el.textContent)).toEqual(['Hunts', 'Points', 'Retrieves']);
    expect(all(sections[0]).filter(el => el.tagName === 'DD').map(el => el.textContent)).toEqual(['4', '11', '5']);
    expect(sections[0].textContent).toContain('Only Maggie\'s own hunts, points and retrieves are counted; training and hunter totals stay separate.');
    expect(sections[0].textContent).toContain('Braced with Boone on 2 recent days.');
    expect(sections[0].textContent).toContain('Training: 2 credited sessions in season 2 · late September.');
    expect(sections[0].textContent).toContain('From the latest 4 career hunts in your journal.');
    expect(sections[0].textContent).not.toContain('Matched to');

    const placeLinks = classed(sections[0], 'dog-record-place').filter(el => el.tagName === 'A');
    expect(placeLinks.map(link => new URL(link.href, 'https://game.test').searchParams.get('area')).sort())
      .toEqual(['pheasant-coverts', 'quail-fields', 'sharptail-prairie']);
    for (const link of placeLinks) {
      const url = new URL(link.href, 'https://game.test');
      expect(url.pathname).toBe('/prepare3d.html');
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ mode: 'career', step: 'ground', dog: 'dog-1' });
      expect(link.getAttribute('aria-label')).toContain('with Maggie');
    }

    expect(sections[1].textContent).toContain('Field notes with Maggie');
    expect(sections[1].textContent).toContain("Maggie's first point came at South Gate");
    expect(sections[1].textContent).toContain('After the hunt: Handled its points cleanly.');
    expect(sections[1].textContent).toContain('Solo');
    expect(sections[1].textContent).toContain('Braced with Boone');
    expect(links(sections[1])).toHaveLength(1);
    expect(sections[1].textContent).not.toContain('End of record');
    expect(dogGroundHref('dog-1', 'quail-fields')).toContain('dog=dog-1');
  });

  it('renders a compact Field record action for the existing dog panel', () => {
    withFakeDocument();
    const career = familyCareer();
    const entry = renderDogRecordEntry(career, 'dog-1') as unknown as FakeElement;
    expect(entry.tagName).toBe('BUTTON');
    expect(entry.className).toContain('dog-record-open');
    expect(entry.id).toBe('prep-dog-record-open');
    expect(entry.getAttribute('aria-label')).toBe("Open Maggie's field record");
    expect(entry.textContent).toContain('Field record');
    expect(entry.title).toBe('First point at Quail Fields · season 1 · early November · 4 recent days in the field journal');

    const fresh = addDogToKennel(emptyCareer(), 'Pip', 'gsp').career;
    expect((renderDogRecordEntry(fresh, 'dog-1') as unknown as FakeElement).title)
      .toContain('First point still ahead. The next walk starts the record.');
    const legacy = { ...fresh, kennel: [{ ...fresh.kennel[0], xp: 120, level: 5 }] };
    expect((renderDogRecordEntry(legacy, 'dog-1') as unknown as FakeElement).title)
      .toContain('Earlier hunts came before this record; new days afield will be kept here.');
  });

  it('keeps retired and fresh records truthful without a return link', () => {
    withFakeDocument();
    const career = familyCareer();
    const retired: Career = {
      ...career, date: { season: 10, week: 0 }, activeDogId: null, braceDogId: null,
      kennel: career.kennel.map((dog, index) => index === 0
        ? { ...dog, bornSeason: 1, lastSeason: 9, retiredSeason: 9 } : dog),
    };
    const sections = renderDogRecordSections(retired, 'dog-1') as unknown as FakeElement[];
    expect(sections[0].textContent).toContain('Retired to the porch');
    expect(sections[0].textContent).toContain('Retired dogs stay on the porch; the ground stays in the record.');
    expect(links(sections[0])).toEqual([]);
    expect(links(sections[1])).toEqual([]);
    expect(classed(sections[0], 'dog-record-place').every(el => el.tagName === 'SPAN')).toBe(true);

    const fresh = addDogToKennel(emptyCareer(), 'Pip', 'gsp').career;
    const freshSections = renderDogRecordSections(fresh, 'dog-1') as unknown as FakeElement[];
    expect(freshSections).toHaveLength(1);
    expect(freshSections[0].textContent).toContain('First point');
    expect(freshSections[0].textContent).toContain('Still ahead');
    expect(freshSections[0].textContent).toContain('No hunts counted for Pip yet — the totals begin with the first recorded hunt.');
    expect(links(freshSections[0])).toEqual([]);
    expect(freshSections[0].textContent).not.toContain('Grounds to remember');
  });

  it('explains a recovered former name and omitted older hunts in the kennel copy', () => {
    withFakeDocument();
    const added = addDogToKennel(emptyCareer(), 'Maggie', 'english-setter');
    const career: Career = {
      ...added.career, hunts: 40, date: { season: 2, week: 3 },
      kennel: [{ ...added.dog, firstPoint: { huntNumber: 39, areaId: 'quail-fields', season: 2 } }],
      recentHunts: [
        journalEntry(40, { areaId: 'quail-fields', date: { season: 2, week: 2 }, dogs: [{ name: 'Maggie', breedId: 'english-setter' }] }),
        journalEntry(39, {
          areaId: 'quail-fields', date: { season: 2, week: 1 },
          dogs: [{ name: 'Pup', breedId: 'english-setter', milestone: 'first-point', note: 'Handled its points cleanly.' }],
        }),
      ],
    };
    const sections = renderDogRecordSections(career, added.dog.id) as unknown as FakeElement[];
    expect(sections[0].textContent).toContain('Days written as Pup are included too.');
    expect(sections[0].textContent).toContain('The journal keeps the latest 2, so 38 older hunts are not counted for Maggie.');
    expect(sections[0].textContent).toContain('Earlier hunts came before Maggie\'s record began, so they aren\'t counted here.');
  });

  it('wires the field record into the Kennel with named-dog return links and fixed dialog pages', () => {
    const root = resolve(__dirname, '..');
    const preparation = readFileSync(resolve(root, 'src/three/preparation.ts'), 'utf8');
    const css = readFileSync(resolve(root, 'src/three/dogRecordView.css'), 'utf8');
    expect(preparation).toContain("params.get('dog')");
    expect(preparation).toContain('dog-outlook-head');
    expect(preparation).toContain("heading.append(node('p', `${lead.name} · ${outlook.ageLabel}`, 'progress-label'), renderDogRecordEntry(career, lead, dogRecordDialogOptions))");
    expect(preparation).toContain('saveDogRename(targetId, rawName)');
    expect(preparation).not.toContain('renderDogRecordSections(career, lead)');
    expect(preparation).toContain('openDogRecordDialog(loadCareer(), dog.id, open)');
    expect(preparation).toContain('field record');
    expect(css).toContain('.dog-record-dialog-body.fit-tight');
    expect(css).toContain('height:min(680px, calc(100dvh - 32px');
    expect(css).toContain('@media (max-width:650px)');
  });
});
