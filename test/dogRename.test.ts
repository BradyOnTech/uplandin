import { afterEach, describe, expect, it, vi } from 'vitest';
import { getArea } from '../src/game/areas';
import {
  addDogToKennel, emptyCareer, loadCareer, saveCareer, setHomeRegion, type Career, type KennelDog, type StorageLike,
} from '../src/game/career';
import { buildDogRecord } from '../src/game/dogRecord';
import { commitDogRename, DOG_NAME_MAX_LENGTH, DOG_NAME_MESSAGE, saveDogRename } from '../src/game/dogRename';
import { readHuntJournal, type CareerJournalEntry } from '../src/game/huntJournal';
import { settleCareerHunt } from '../src/game/huntResults';
import { mulberry32 } from '../src/game/math';
import { applySaveDetailed, exportSaveResult, parseSave } from '../src/game/saveFile';
import { createHunt } from '../src/game/state';
import { renderDogRecordSections, openDogRecordDialog, renderDogRecordEntry } from '../src/three/dogRecordView';

vi.mock('../src/three/fitPager', () => ({
  fitPages: () => ({ refresh() {}, dispose() {}, page: () => 0, pages: () => 1, reveal: () => true }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

const PRINT = `data:image/webp;base64,${'A'.repeat(400)}`;
const PRINT_TWO = `data:image/jpeg;base64,${'B'.repeat(400)}`;

const entry = (huntNumber: number, change: Partial<CareerJournalEntry> = {}): CareerJournalEntry => ({
  huntNumber, id: `hunt-${huntNumber}`, areaId: 'quail-fields', date: { season: 1, week: 9 },
  retrieved: 1, downed: 1, escaped: 1, pointFlushes: 1, doubles: 0, henDowns: 0, hunterXp: 2,
  dogs: [{ name: 'Maggie', breedId: 'english-setter' }],
  ...change,
});

function memory(initial: Record<string, string> = {}): StorageLike & {
  data: Record<string, string>;
  failNextWrite: boolean;
  verifyNextWrite: boolean;
  writes: number;
} {
  const data = { ...initial };
  const store = {
    data,
    failNextWrite: false,
    verifyNextWrite: false,
    writes: 0,
    getItem(key: string) { return data[key] ?? null; },
    setItem(key: string, value: string) {
      store.writes++;
      if (store.failNextWrite) { store.failNextWrite = false; throw new Error('Quota exceeded'); }
      if (store.verifyNextWrite) { store.verifyNextWrite = false; data[key] = `${value}corrupt`; return; }
      data[key] = value;
    },
    removeItem(key: string) { delete data[key]; },
  };
  return store;
}

function familyCareer(): Career {
  const lead = addDogToKennel(setHomeRegion(emptyCareer(), 'southern-plains'), 'Maggie', 'english-setter', 'orange-belton');
  const mate = addDogToKennel(lead.career, 'Boone', 'gsp');
  const retired = addDogToKennel(mate.career, 'Belle', 'english-setter');
  return {
    ...retired.career,
    hunts: 4, downed: 6, escaped: 5, date: { season: 2, week: 5 },
    activeDogId: lead.dog.id, braceDogId: mate.dog.id,
    hunter: { ...retired.career.hunter, level: 7, xp: 450 },
    areas: { 'quail-fields': { hunts: 2, downed: 4, escaped: 3, best: 2 } },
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
      { ...retired.dog, lastSeason: 1, retiredSeason: 1, bornSeason: 1 },
    ],
    recentHunts: [
      entry(4, {
        areaId: 'sharptail-prairie', date: { season: 2, week: 4 }, photo: PRINT,
        dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'Relocated 1 running bird to a fresh point.' }],
        story: 'Maggie relocated a running bird and held it until you walked in.',
        next: 'Work the same draw again.',
      }),
      entry(3, {
        areaId: 'pheasant-coverts', date: { season: 2, week: 2 }, photo: PRINT_TWO,
        dogs: [
          { name: 'Maggie', breedId: 'english-setter', note: 'Handled its points cleanly.' },
          { name: 'Boone', breedId: 'gsp', note: 'Backed its bracemate’s point once.' },
        ],
        story: 'Maggie and Boone each held a point.',
      }),
      entry(2, {
        areaId: 'pheasant-coverts', date: { season: 1, week: 20 },
        dogs: [
          { name: 'Maggie', breedId: 'english-setter', note: 'A steady day’s work.' },
          { name: 'Boone', breedId: 'gsp', note: 'A steady day’s work.', milestone: 'first-point' },
        ],
      }),
      entry(1, {
        areaId: 'quail-fields', date: { season: 1, week: 9 },
        dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'Handled its points cleanly.', milestone: 'first-point' }],
        story: "Maggie's first point came at South Gate on a frosty, breezy morning.",
      }),
    ],
  };
}

const dog = (career: Career, id: string) => career.kennel.find(candidate => candidate.id === id)!;
const withoutName = (value: KennelDog) => { const { name: _name, ...rest } = value; return rest; };

describe('explicit Field record rename transaction', () => {
  it('trims the name and changes only that dog while preserving stats, dates, prints and historic names', () => {
    const career = familyCareer();
    const snapshot = JSON.parse(JSON.stringify(career));
    const result = commitDogRename(career, 'dog-1', '  Bella  ');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.changed).toBe(true);
    expect(result.dog).toMatchObject({ id: 'dog-1', name: 'Bella', breedId: 'english-setter' });
    expect(result.career.kennel.map(d => d.id)).toEqual(['dog-1', 'dog-2', 'dog-3']);
    expect(result.career.kennel[0].name).toBe('Bella');
    expect(withoutName(result.career.kennel[0])).toEqual(withoutName(career.kennel[0]));
    expect(result.career.kennel[1]).toEqual(career.kennel[1]);
    expect(result.career.kennel[2]).toEqual(career.kennel[2]);
    for (const key of ['hunts', 'downed', 'escaped', 'areas', 'hunter', 'date', 'activeDogId', 'braceDogId',
      'regionsUnlocked', 'homeRegionId', 'version', 'instanceId'] as const) {
      expect(result.career[key]).toEqual(career[key]);
    }
    // Original career was not mutated.
    expect(career).toEqual(snapshot);
    // Old notes keep their historic names and bytes; only reliable id-less
    // slots gain this dog's stable id.
    const before = readHuntJournal(career), after = readHuntJournal(result.career);
    expect(after).toHaveLength(before.length);
    for (const [index, row] of after.entries()) {
      const prior = before[index];
      expect(row.huntNumber).toBe(prior.huntNumber);
      expect(row.areaId).toBe(prior.areaId);
      expect(row.date).toEqual(prior.date);
      expect(row.photo).toBe(prior.photo);
      expect(row.story).toBe(prior.story);
      expect(row.next).toBe(prior.next);
      expect(row.dogs).toHaveLength(prior.dogs.length);
      expect(row.dogs.map(slot => slot.name)).toEqual(prior.dogs.map(slot => slot.name));
      expect(row.dogs.map(slot => slot.breedId)).toEqual(prior.dogs.map(slot => slot.breedId));
      expect(row.dogs.map(slot => slot.note)).toEqual(prior.dogs.map(slot => slot.note));
      expect(row.dogs.map(slot => slot.milestone)).toEqual(prior.dogs.map(slot => slot.milestone));
    }
    for (const row of result.career.recentHunts!) {
      const slot = row.dogs.find(candidate => candidate.name === 'Maggie' && candidate.breedId === 'english-setter');
      if (slot) expect(slot.dogId).toBe('dog-1');
      for (const candidate of row.dogs) {
        if (candidate.name === 'Boone') expect(candidate.dogId).toBeUndefined();
      }
    }
    const record = buildDogRecord(result.career, 'dog-1');
    expect(record.name).toBe('Bella');
    expect(record.days.map(day => day.huntNumber)).toEqual([4, 3, 2, 1]);
    expect(record.days[0].photo).toBe(PRINT);
    expect(record.days[0].note).toBe('Relocated 1 running bird to a fresh point.');
    expect(record.days[0].story).toContain('Maggie relocated a running bird');
    expect(record.days[0].partner).toBeNull();
    expect(record.memory?.story).toContain("Maggie's first point came at South Gate");
    expect(record.lifetime).toEqual({ hunts: 4, points: 11, retrieves: 5 });
    expect(record.training).toEqual({ season: 2, week: 3, sessions: 2, skillXp: 8, dogXp: 4 });
    expect(record.firstPoint).toMatchObject({ huntNumber: 1, areaId: 'quail-fields', season: 1 });
    expect(record.scope.formerName).toBe('Maggie');
    expect(record.scope.matchedEntries).toBe(4);
  });

  it('rejects empty, overlong, unknown, retired and duplicate names with clear messages and changes nothing', () => {
    const career = familyCareer();
    const raw = JSON.stringify(career);
    for (const value of ['', '   ', '\t\n', 'A'.repeat(121)]) {
      const result = commitDogRename(career, 'dog-1', value);
      expect(result).toMatchObject({ ok: false, code: 'invalid-name', message: DOG_NAME_MESSAGE });
    }
    expect(commitDogRename(career, 'missing-dog', 'Bella')).toMatchObject({ ok: false, code: 'unknown-dog' });
    expect(commitDogRename(career, 'dog-3', 'Bella')).toMatchObject({ ok: false, code: 'retired-dog' });
    for (const duplicate of ['Boone', 'boone', '  BOONE  ', 'Belle', 'bel le']) {
      const result = commitDogRename(career, 'dog-1', duplicate);
      if (duplicate === 'bel le') {
        // A space inside a different name is not a duplicate of Belle.
        expect(result.ok).toBe(true);
      } else {
        expect(result).toMatchObject({ ok: false, code: 'duplicate-name' });
        if (!result.ok) expect(result.message).toContain('already named');
      }
    }
    const duplicate = commitDogRename(career, 'dog-1', '  bOoNe ');
    expect(duplicate).toMatchObject({ ok: false, code: 'duplicate-name' });
    if (!duplicate.ok) expect(duplicate.message).toContain('Boone');
    // Internal whitespace differences still count as confusing duplicates.
    const spaced: Career = { ...career, kennel: career.kennel.map(d => d.id === 'dog-2' ? { ...d, name: 'Mary  Jane' } : d) };
    expect(commitDogRename(spaced, 'dog-1', 'mary jane')).toMatchObject({ ok: false, code: 'duplicate-name' });
    // Same dog with same trimmed name is an explicit no-op and never writes or binds.
    const noop = commitDogRename(career, 'dog-1', '  Maggie  ');
    expect(noop).toMatchObject({ ok: true, changed: false });
    if (noop.ok) {
      expect(noop.career).toBe(career);
      expect(noop.career.recentHunts!.every(row => row.dogs.every(slot => slot.dogId === undefined))).toBe(true);
    }
    // Exactly 120 trimmed characters are allowed.
    const longName = 'A'.repeat(120);
    expect(commitDogRename(career, 'dog-1', `  ${longName}  `)).toMatchObject({ ok: true, changed: true });
    expect(JSON.stringify(career)).toBe(raw);
  });

  it('keeps reliable pre-ID notes and first-point aliases after rename, without guessing ambiguous or unknown ids', () => {
    const lead = addDogToKennel(setHomeRegion(emptyCareer(), 'southern-plains'), 'Maggie', 'english-setter');
    const mate = addDogToKennel(lead.career, 'Boone', 'gsp');
    const career: Career = {
      ...mate.career,
      hunts: 5, activeDogId: lead.dog.id, braceDogId: mate.dog.id,
      kennel: [
        { ...lead.dog, firstPoint: { huntNumber: 2, areaId: 'quail-fields', season: 1 }, lifetime: { hunts: 4, points: 6, retrieves: 2 } },
        { ...mate.dog, lifetime: { hunts: 1, points: 1, retrieves: 1 } },
      ],
      recentHunts: [
        entry(5, { date: { season: 1, week: 18 }, dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'New id day.' }] }),
        entry(4, {
          date: { season: 1, week: 15 },
          dogs: [{ name: 'Maggie', breedId: 'english-setter', dogId: 'dog-2', note: 'Mismatched explicit id.' }],
        }),
        entry(3, {
          date: { season: 1, week: 12 },
          dogs: [{ name: 'Maggie', breedId: 'english-setter', dogId: 'dog-999', note: 'Unknown explicit id.' }],
        }),
        entry(2, {
          date: { season: 1, week: 9 },
          dogs: [{ name: 'Pup', breedId: 'english-setter', milestone: 'first-point', note: 'Old first point.' }],
          story: "Pup's first point came at South Gate.",
        }),
        entry(1, {
          date: { season: 1, week: 4 },
          dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'Older id-less note.' }],
        }),
      ],
    };
    // Viewing a record is pure: no dog ids are added on load/preview/parse.
    const before = buildDogRecord(career, 'dog-1');
    expect(before.days.map(day => day.huntNumber)).toEqual([5, 2, 1]);
    expect(before.scope.formerName).toBe('Pup');
    expect(buildDogRecord(career, 'dog-1')).toEqual(before);
    expect(career.recentHunts![3].dogs[0]).not.toHaveProperty('dogId');
    const previewStore = memory();
    expect(saveCareer(career, previewStore)).toBe(true);
    expect(loadCareer(previewStore).recentHunts![3].dogs[0]).not.toHaveProperty('dogId');
    const previewExport = exportSaveResult(previewStore, new Date('2026-12-22T00:00:00Z'));
    expect(previewExport.ok).toBe(true);
    if (previewExport.ok) {
      const previewParsed = parseSave(JSON.stringify(previewExport.save));
      expect(previewParsed.ok).toBe(true);
      if (previewParsed.ok) expect(previewParsed.save.career.recentHunts![3].dogs[0]).not.toHaveProperty('dogId');
    }

    const result = commitDogRename(career, 'dog-1', 'Bella');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const rows = result.career.recentHunts!;
    expect(rows[4].dogs[0].dogId).toBe('dog-1'); // older current-name note bound
    expect(rows[3].dogs[0].dogId).toBe('dog-1'); // unique first-point alias bound
    expect(rows[2].dogs[0].dogId).toBe('dog-999'); // unknown id untouched
    expect(rows[1].dogs[0].dogId).toBe('dog-2'); // mismatched explicit id untouched
    // Names, notes, story and first-point wording stay historic.
    expect(rows[4].dogs[0]).toMatchObject({ name: 'Maggie', note: 'Older id-less note.', dogId: 'dog-1' });
    expect(rows[3].dogs[0]).toMatchObject({ name: 'Pup', note: 'Old first point.', milestone: 'first-point', dogId: 'dog-1' });
    expect(rows[3].story).toBe("Pup's first point came at South Gate.");
    const record = buildDogRecord(result.career, 'dog-1');
    expect(record.days.map(day => day.huntNumber)).toEqual([5, 2, 1]);
    expect(record.days[0].note).toBe('New id day.');
    expect(record.days[2].note).toBe('Older id-less note.');
    expect(record.firstPoint?.day?.huntNumber).toBe(2);
    expect(record.firstPoint?.day?.story).toContain("Pup's first point");
    expect(record.lifetime).toEqual({ hunts: 4, points: 6, retrieves: 2 });
    // Explicit mismatch stays with the other dog and never leaks back.
    expect(buildDogRecord(result.career, 'dog-2').days.map(day => day.huntNumber)).toEqual([4]);
    expect(buildDogRecord(result.career, 'dog-2').days[0].note).toBe('Mismatched explicit id.');

    // Ambiguous duplicate-name legacy days are never bound or credited to the renamed dog.
    const first = addDogToKennel(emptyCareer(), 'Sage', 'gsp');
    const second = addDogToKennel(first.career, 'Sage', 'gsp');
    const duplicate: Career = {
      ...second.career, hunts: 1,
      recentHunts: [entry(1, { dogs: [{ name: 'Sage', breedId: 'gsp', note: 'Ambiguous legacy day.' }] })],
    };
    const ambiguous = commitDogRename(duplicate, 'dog-1', 'Bella');
    expect(ambiguous.ok).toBe(true);
    if (!ambiguous.ok) return;
    expect(ambiguous.career.recentHunts![0].dogs[0]).not.toHaveProperty('dogId');
    expect(buildDogRecord(ambiguous.career, 'dog-1').days).toEqual([]);
  });

  it('keeps explicit ID history credited across rename without rewriting its historic fields', () => {
    const base = familyCareer();
    const explicit: Career = {
      ...base,
      recentHunts: [
        entry(6, { id: 'hunt-6', dogs: [{ name: 'Old Maggie', breedId: 'english-setter', dogId: 'dog-1', note: 'ID history.' }] }),
        ...base.recentHunts!,
      ],
    };
    const before = buildDogRecord(explicit, 'dog-1');
    expect(before.days.map(day => day.huntNumber)).toEqual([6, 4, 3, 2, 1]);
    const result = commitDogRename(explicit, 'dog-1', 'Bella');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.career.recentHunts![0].dogs[0]).toEqual({
      name: 'Old Maggie', breedId: 'english-setter', dogId: 'dog-1', note: 'ID history.',
    });
    const record = buildDogRecord(result.career, 'dog-1');
    expect(record.days[0]).toMatchObject({ huntNumber: 6, note: 'ID history.' });
    expect(record.days[1]).toMatchObject({ huntNumber: 4, note: 'Relocated 1 running bird to a fresh point.' });
    expect(record.scope.formerName).toBe('Old Maggie');
    expect(buildDogRecord(result.career, 'dog-2').days.map(day => day.huntNumber)).toEqual([3, 2]);
  });

  it('aligns rename validation with the 1–120 kennel rule and preserves long existing names without writes', () => {
    const career = familyCareer();
    const thirty = 'A'.repeat(30);
    expect(commitDogRename(career, 'dog-1', thirty)).toMatchObject({ ok: true, changed: true });
    const maxName = 'B'.repeat(DOG_NAME_MAX_LENGTH);
    const atLimit = commitDogRename(career, 'dog-1', maxName);
    expect(atLimit).toMatchObject({ ok: true, changed: true });
    if (atLimit.ok) expect(atLimit.career.kennel[0].name).toHaveLength(DOG_NAME_MAX_LENGTH);
    expect(commitDogRename(career, 'dog-1', 'B'.repeat(DOG_NAME_MAX_LENGTH + 1)))
      .toMatchObject({ ok: false, code: 'invalid-name', message: DOG_NAME_MESSAGE });

    // A legitimate old/imported name can exceed the old 24-char entry UI limit.
    // Even a legacy name longer than today's 120-char rule is never truncated
    // or rewritten just by confirming the edit unchanged.
    const legacyName = 'C'.repeat(DOG_NAME_MAX_LENGTH + 10);
    const legacyCareer: Career = {
      ...career,
      kennel: career.kennel.map(dogSlot => dogSlot.id === 'dog-1' ? { ...dogSlot, name: legacyName } : dogSlot),
    };
    const store = memory();
    expect(saveCareer(legacyCareer, store)).toBe(true);
    const rawBefore = store.data['uplandin.career.v1'];
    const writesBefore = store.writes;
    const untouched = saveDogRename('dog-1', legacyName, store);
    expect(untouched).toMatchObject({ ok: true, changed: false });
    if (untouched.ok) {
      expect(untouched.career.kennel[0].name).toBe(legacyName);
      expect(untouched.career.kennel[0].name).toHaveLength(legacyName.length);
    }
    const paddedUntouched = saveDogRename('dog-1', `  ${legacyName}  `, store);
    expect(paddedUntouched).toMatchObject({ ok: true, changed: false });
    expect(store.writes).toBe(writesBefore);
    expect(store.data['uplandin.career.v1']).toBe(rawBefore);
    expect(dog(loadCareer(store), 'dog-1').name).toBe(legacyName);
    // Editing it to another overlong value is refused; shortening to the 120
    // boundary saves explicitly.
    expect(saveDogRename('dog-1', 'D'.repeat(DOG_NAME_MAX_LENGTH + 1), store))
      .toMatchObject({ ok: false, code: 'invalid-name', message: DOG_NAME_MESSAGE });
    expect(store.data['uplandin.career.v1']).toBe(rawBefore);
    expect(saveDogRename('dog-1', maxName, store)).toMatchObject({ ok: true, changed: true });
    expect(dog(loadCareer(store), 'dog-1').name).toBe(maxName);
  });

  it('keeps progression identical and writes new settled hunts under the new name with the same stable id', () => {
    const career = familyCareer();
    const renamed = commitDogRename(career, 'dog-1', 'Bella');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    const before = career.kennel[0], after = renamed.career.kennel[0];
    for (const key of ['id', 'breedId', 'level', 'xp', 'bornSeason', 'development', 'training', 'firstPoint',
      'lifetime', 'lastSeason', 'retiredSeason', 'coatId'] as const) {
      expect(after[key]).toEqual(before[key]);
    }
    expect(renamed.career.hunter).toEqual(career.hunter);
    expect(renamed.career.date).toEqual(career.date);
    expect(renamed.career.areas).toEqual(career.areas);
    const makeHunt = () => {
      const hunt = createHunt(getArea('quail-fields'), mulberry32(22));
      hunt.dogWork[0] = { pointFlushes: 1, retrieves: 1, downedOverPoint: 0 };
      hunt.dogWork[1] = { pointFlushes: 2, retrieves: 0, downedOverPoint: 0 };
      return hunt;
    };
    const originalSettled = settleCareerHunt(career, makeHunt(), [career.kennel[0], career.kennel[1]]);
    const renamedSettled = settleCareerHunt(renamed.career, makeHunt(), [renamed.career.kennel[0], renamed.career.kennel[1]]);
    expect(renamedSettled.dogAwards.map(({ name: _name, ...rest }) => rest))
      .toEqual(originalSettled.dogAwards.map(({ name: _name, ...rest }) => rest));
    expect(renamedSettled.dogAwards.map(award => award.name)).toEqual(['Bella', 'Boone']);
    expect(renamedSettled.career.kennel.map(d => ({ id: d.id, xp: d.xp, level: d.level, lifetime: d.lifetime })))
      .toEqual(originalSettled.career.kennel.map(d => ({ id: d.id, xp: d.xp, level: d.level, lifetime: d.lifetime })));
    expect(renamedSettled.career.hunts).toBe(originalSettled.career.hunts);
    expect(renamedSettled.career.date).toEqual(originalSettled.career.date);
    const newEntry = renamedSettled.career.recentHunts![0];
    expect(newEntry.dogs.map(slot => ({ name: slot.name, dogId: slot.dogId }))).toEqual([
      { name: 'Bella', dogId: 'dog-1' },
      { name: 'Boone', dogId: 'dog-2' },
    ]);
    // The older entries kept their historic names and notes.
    expect(renamedSettled.career.recentHunts!.slice(1).map(row => row.huntNumber)).toEqual([4, 3, 2, 1]);
    expect(renamedSettled.career.recentHunts!.find(row => row.huntNumber === 4)!.dogs[0].name).toBe('Maggie');
    const record = buildDogRecord(renamedSettled.career, 'dog-1');
    expect(record.days[0].huntNumber).toBe(renamedSettled.career.hunts);
    expect(record.days[0].partner?.name).toBe('Boone');
    expect(record.days.slice(1).map(day => day.huntNumber)).toEqual([4, 3, 2, 1]);
  });

  it('saves once through the verified pathway and leaves the old save intact on write/verify failure', () => {
    const career = familyCareer();
    const store = memory();
    expect(saveCareer(career, store)).toBe(true);
    const beforeWrites = store.writes;
    const saved = saveDogRename('dog-1', 'Bella', store);
    expect(saved).toMatchObject({ ok: true, changed: true });
    if (!saved.ok) return;
    expect(store.writes - beforeWrites).toBe(1);
    expect(dog(loadCareer(store), 'dog-1').name).toBe('Bella');
    expect(loadCareer(store).recentHunts![0].dogs[0].dogId).toBe('dog-1');

    // Write failure: old save kept, clear message, retry succeeds.
    const failing = memory();
    expect(saveCareer(career, failing)).toBe(true);
    const originalRaw = failing.data['uplandin.career.v1'];
    failing.failNextWrite = true;
    const failed = saveDogRename('dog-1', 'Bella', failing);
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.code).toBe('save-failed');
      expect(failed.message).toContain('That name didn’t save');
      expect(failed.message).toContain('Maggie');
      expect(failed.message).toContain('Check site storage');
    }
    expect(failing.data['uplandin.career.v1']).toBe(originalRaw);
    expect(dog(loadCareer(failing), 'dog-1').name).toBe('Maggie');
    const retried = saveDogRename('dog-1', 'Bella', failing);
    expect(retried).toMatchObject({ ok: true, changed: true });
    expect(dog(loadCareer(failing), 'dog-1').name).toBe('Bella');

    // Unverified write: restored to the previous raw save, then retry succeeds.
    const unverified = memory();
    expect(saveCareer(career, unverified)).toBe(true);
    const restoreRaw = unverified.data['uplandin.career.v1'];
    unverified.verifyNextWrite = true;
    const verifyFailed = saveDogRename('dog-1', 'Bella', unverified);
    expect(verifyFailed.ok).toBe(false);
    if (!verifyFailed.ok) expect(verifyFailed.message).toContain('Maggie');
    expect(unverified.data['uplandin.career.v1']).toBe(restoreRaw);
    expect(dog(loadCareer(unverified), 'dog-1').name).toBe('Maggie');
    expect(saveDogRename('dog-1', 'Bella', unverified)).toMatchObject({ ok: true, changed: true });
    expect(dog(loadCareer(unverified), 'dog-1').name).toBe('Bella');
    // No-op does not write; invalid/duplicate does not write.
    const writes = unverified.writes;
    expect(saveDogRename('dog-1', '  Bella  ', unverified)).toMatchObject({ ok: true, changed: false });
    expect(saveDogRename('dog-2', 'Bella', unverified)).toMatchObject({ ok: false, code: 'duplicate-name' });
    expect(saveDogRename('dog-2', '', unverified)).toMatchObject({ ok: false, code: 'invalid-name' });
    expect(unverified.writes).toBe(writes);
  });

  it('round-trips renamed saves, old prints, legacy saves without ids and XSS-shaped names through export/import', () => {
    const career = familyCareer();
    const renamed = commitDogRename(career, 'dog-1', 'Bella');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    const store = memory();
    expect(saveCareer(career, store)).toBe(true);
    expect(saveDogRename('dog-1', 'Bella', store)).toMatchObject({ ok: true, changed: true });
    const loaded = loadCareer(store);
    const originalRecord = buildDogRecord(loaded, 'dog-1');
    expect(originalRecord.days.map(day => day.huntNumber)).toEqual([4, 3, 2, 1]);
    expect(originalRecord.days[0].photo).toBe(PRINT);
    expect(originalRecord.scope.formerName).toBe('Maggie');
    const exported = exportSaveResult(store, new Date('2026-12-22T00:00:00Z'));
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const parsed = parseSave(JSON.stringify(exported.save));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const importedStore = memory();
    expect(applySaveDetailed(parsed.save, importedStore).ok).toBe(true);
    const imported = loadCareer(importedStore);
    expect(imported.kennel[0]).toMatchObject({ id: 'dog-1', name: 'Bella' });
    const importedRecord = buildDogRecord(imported, 'dog-1');
    expect(importedRecord.days.map(day => day.huntNumber)).toEqual([4, 3, 2, 1]);
    expect(importedRecord.days[0].photo).toBe(PRINT);
    expect(importedRecord.scope.formerName).toBe('Maggie');
    expect(importedRecord.lifetime).toEqual(originalRecord.lifetime);
    expect(importedRecord.firstPoint).toEqual(originalRecord.firstPoint);
    // Legacy saves/journal rows without dogId remain valid; no new mandatory field.
    const legacy = JSON.parse(JSON.stringify(exported.save));
    for (const row of legacy.career.recentHunts) for (const dogSlot of row.dogs) delete dogSlot.dogId;
    const legacyParsed = parseSave(JSON.stringify(legacy));
    expect(legacyParsed.ok).toBe(true);
    if (legacyParsed.ok) {
      expect(legacyParsed.save.career.kennel[0].name).toBe('Bella');
      expect(legacyParsed.save.career.recentHunts![0].dogs[0]).not.toHaveProperty('dogId');
    }
    // XSS-shaped name is stored as text and rendered with textContent only.
    const hostile = '<img src=x onerror=alert(1)>';
    const xss = commitDogRename(career, 'dog-1', hostile);
    expect(xss.ok).toBe(true);
    if (!xss.ok) return;
    expect(xss.career.kennel[0].name).toBe(hostile);
    vi.stubGlobal('document', new FakeDocument());
    const sections = renderDogRecordSections(xss.career, 'dog-1') as unknown as FakeElement[];
    expect(sections[0].textContent).toContain(hostile);
    expect(allElements(sections[0]).filter(el => el.tagName === 'IMG')).toEqual([]);
    // Hostile duplicate message is plain text as well.
    const hostileDup = commitDogRename({ ...career, kennel: career.kennel.map(d => d.id === 'dog-2' ? { ...d, name: '<b>Boone</b>' } : d) }, 'dog-1', '<b>Boone</b>');
    expect(hostileDup.ok).toBe(false);
    if (!hostileDup.ok) expect(hostileDup.message).toContain('<b>Boone</b>');
  });
});

class FakeElement extends EventTarget {
  readonly tagName: string;
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  private classes = new Set<string>();
  private ownText = '';
  id = ''; name = ''; type = ''; title = ''; href = ''; src = ''; alt = ''; placeholder = '';
  loading = ''; decoding = ''; download = ''; htmlFor = ''; value = ''; maxLength = -1;
  tabIndex = 0; hidden = false; disabled = false; required = false; noValidate = false; open = false;
  autocomplete = ''; focusCount = 0; selectCount = 0;
  constructor(tag: string) { super(); this.tagName = tag.toUpperCase(); }
  get className(): string { return [...this.classes].join(' '); }
  set className(value: string) { this.classes = new Set(value.split(/\s+/).filter(Boolean)); }
  get classList() {
    return {
      add: (...names: string[]) => { for (const name of names) this.classes.add(name); },
      remove: (...names: string[]) => { for (const name of names) this.classes.delete(name); },
      toggle: (name: string, force?: boolean) => {
        const on = force === undefined ? !this.classes.has(name) : force;
        if (on) this.classes.add(name); else this.classes.delete(name);
        return on;
      },
      contains: (name: string) => this.classes.has(name),
    };
  }
  get textContent(): string { return this.ownText + this.children.map(child => child.textContent).join(''); }
  set textContent(value: string) { this.ownText = String(value); this.children = []; }
  get isConnected(): boolean {
    let current: FakeElement | null = this;
    while (current) { if (current === (globalThis.document as unknown as FakeDocument)?.body) return true; current = current.parentElement; }
    return false;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
    else if (name === 'class') this.className = value;
    else if (name === 'aria-label') this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string): boolean { return this.attributes.has(name); }
  removeAttribute(name: string): void { this.attributes.delete(name); }
  append(...nodes: FakeElement[]): void { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  replaceChildren(...nodes: FakeElement[]): void { this.ownText = ''; this.children = []; this.append(...nodes); }
  remove(): void {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = null;
  }
  focus(): void {
    this.focusCount++;
    const doc = globalThis.document as unknown as FakeDocument;
    if (doc && 'activeElement' in doc) doc.activeElement = this;
  }
  select(): void { this.selectCount++; }
  click(): void {
    if (this.tagName === 'BUTTON' && this.type === 'submit') {
      const form = this.closest('FORM');
      if (form) { form.dispatchEvent(new Event('submit', { cancelable: true })); return; }
    }
    this.dispatchEvent(new Event('click', { cancelable: true }));
  }
  showModal(): void { this.open = true; }
  close(): void { this.open = false; this.dispatchEvent(new Event('close')); }
  closest(selector: string): FakeElement | null {
    let current: FakeElement | null = this;
    while (current) { if (matches(current, selector)) return current; current = current.parentElement; }
    return null;
  }
  querySelector(selector: string): FakeElement | null { return this.querySelectorAll(selector)[0] ?? null; }
  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement) => {
      for (const child of node.children) {
        if (selector.startsWith('.') && child.className.split(/\s+/).includes(selector.slice(1))) out.push(child);
        else if (selector.startsWith('#') && child.id === selector.slice(1)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
}

class FakeDocument {
  readonly body = new FakeElement('body');
  activeElement: FakeElement | null = null;
  createElement(tag: string): FakeElement { return new FakeElement(tag); }
  getElementById(id: string): FakeElement | null {
    const visit = (node: FakeElement): FakeElement | null => {
      if (node.id === id) return node;
      for (const child of node.children) { const found = visit(child); if (found) return found; }
      return null;
    };
    return visit(this.body);
  }
  querySelector(selector: string): FakeElement | null {
    return selector.startsWith('#') ? this.getElementById(selector.slice(1)) : this.body.querySelector(selector);
  }
}

function matches(element: FakeElement, selector: string): boolean {
  if (selector.startsWith('.')) return element.className.split(/\s+/).includes(selector.slice(1));
  if (selector.startsWith('#')) return element.id === selector.slice(1);
  return element.tagName === selector.toUpperCase();
}

function allElements(root: FakeElement): FakeElement[] {
  const out: FakeElement[] = [];
  const visit = (el: FakeElement) => { for (const child of el.children) { out.push(child); visit(child); } };
  visit(root);
  return out;
}

function keydown(target: FakeElement, key: string): Event {
  const event = new Event('keydown', { cancelable: true });
  Object.defineProperty(event, 'key', { value: key });
  Object.defineProperty(event, 'isComposing', { value: false });
  target.dispatchEvent(event);
  return event;
}

function mountDialog(options: Parameters<typeof openDogRecordDialog>[3], source = familyCareer()) {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  const opener = new FakeElement('button');
  doc.body.append(opener);
  openDogRecordDialog(source, 'dog-1', opener as unknown as HTMLElement, options);
  const dialog = doc.getElementById('dog-record-dialog')!;
  return { doc, dialog, opener };
}

describe('Field record rename dialog controls', () => {
  it('shows a compact Rename action only for working dogs with a rename handler and wraps keyboard/touch controls accessibly', () => {
    const store = memory();
    expect(saveCareer(familyCareer(), store)).toBe(true);
    const options = { onRename: (id: string, name: string) => {
      const result = saveDogRename(id, name, store);
      return result.ok ? { ok: true, career: result.career } : { ok: false, message: result.message };
    } };
    const first = mountDialog(options);
    const rename = first.doc.getElementById('dog-record-rename-open')!;
    expect(rename).toBeTruthy();
    expect(rename.tagName).toBe('BUTTON');
    expect(rename.textContent).toBe('Rename');
    expect(rename.hidden).toBe(false);
    expect(first.doc.getElementById('dog-record-dialog-title')?.textContent).toBe("Maggie's field record");
    expect(first.dialog.textContent).toContain('Rename');
    // Close and pages remain present.
    expect(first.doc.getElementById('dog-record-dialog-close')?.textContent).toBe('Close');
    first.doc.getElementById('dog-record-dialog-close')!.click();
    vi.unstubAllGlobals();

    // Read-only without a callback.
    const readOnly = mountDialog({});
    expect(readOnly.doc.getElementById('dog-record-rename-open')).toBeNull();
    expect(readOnly.doc.getElementById('dog-record-rename-form')).toBeNull();
    vi.unstubAllGlobals();

    // Retired dogs never expose rename, even if a handler is supplied.
    const retired = familyCareer();
    const retiredCareer: Career = { ...retired, kennel: retired.kennel.map(d => d.id === 'dog-1' ? { ...d, lastSeason: 1, retiredSeason: 1 } : d) };
    const doc = new FakeDocument();
    vi.stubGlobal('document', doc);
    openDogRecordDialog(retiredCareer, 'dog-1', undefined, options);
    expect(doc.getElementById('dog-record-rename-open')).toBeNull();
  });

  it('opens inline edit with focused named controls, cancels on Cancel and Escape before closing, and restores focus after prep re-render', async () => {
    const store = memory();
    expect(saveCareer(familyCareer(), store)).toBe(true);
    const onRename = vi.fn();
    const { doc, dialog, opener } = mountDialog({ onRename, onRenamed: vi.fn() });
    const rename = doc.getElementById('dog-record-rename-open')!;
    const form = doc.getElementById('dog-record-rename-form')!;
    const input = doc.getElementById('dog-record-rename-input')!;
    expect(form.hidden).toBe(true);
    expect(input.maxLength).toBe(-1);
    expect(input.hasAttribute('maxlength')).toBe(false);
    expect(input.required).toBe(true);
    expect(allElements(form).some(el => el.tagName === 'LABEL' && el.htmlFor === 'dog-record-rename-input' && el.textContent === 'New name')).toBe(true);
    expect(allElements(form).some(el => el.tagName === 'BUTTON' && el.textContent === 'Save')).toBe(true);
    expect(allElements(form).some(el => el.tagName === 'BUTTON' && el.textContent === 'Cancel')).toBe(true);

    rename.click();
    expect(form.hidden).toBe(false);
    expect(rename.hidden).toBe(true);
    expect(input.value).toBe('Maggie');
    expect(doc.activeElement).toBe(input);
    expect(input.selectCount).toBe(1);

    // Cancel exits edit, focuses Rename, and never calls rename.
    const cancel = allElements(form).find(el => el.tagName === 'BUTTON' && el.textContent === 'Cancel')!;
    input.value = 'Draft';
    cancel.click();
    expect(form.hidden).toBe(true);
    expect(rename.hidden).toBe(false);
    expect(doc.activeElement).toBe(rename);
    expect(onRename).not.toHaveBeenCalled();
    expect(dialog.open).toBe(true);

    // Escape while editing cancels only the edit and does not close the dialog.
    rename.click();
    input.value = 'Draft';
    const escapeEdit = keydown(input, 'Escape');
    expect(escapeEdit.defaultPrevented).toBe(true);
    expect(form.hidden).toBe(true);
    expect(doc.activeElement).toBe(rename);
    expect(dialog.open).toBe(true);
    const cancelFromKey = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancelFromKey);
    expect(cancelFromKey.defaultPrevented).toBe(true);
    expect(dialog.open).toBe(true);
    // Once the edit is gone, Escape is left to close the dialog natively.
    const escapeClose = keydown(dialog, 'Escape');
    expect(escapeClose.defaultPrevented).toBe(false);
    await new Promise(done => setTimeout(done, 5));

    // After a prep re-render the old opener is gone, so close focuses the new one.
    opener.remove();
    const newOpener = new FakeElement('button');
    newOpener.id = 'prep-dog-record-open';
    doc.body.append(newOpener);
    doc.getElementById('dog-record-dialog-close')!.click();
    expect(dialog.open).toBe(false);
    expect(doc.getElementById('dog-record-dialog')).toBeNull();
    expect(doc.activeElement).toBe(newOpener);
  });

  it('rejects empty and duplicate names inline, keeps the form open, and saves success with refreshed dialog and bound old notes', () => {
    const store = memory();
    expect(saveCareer(familyCareer(), store)).toBe(true);
    const onRenamed = vi.fn();
    const options = {
      onRename: (id: string, name: string) => {
        const result = saveDogRename(id, name, store);
        return result.ok ? { ok: true, career: result.career } : { ok: false, message: result.message };
      },
      onRenamed,
    };
    const { doc, dialog } = mountDialog(options);
    const rename = doc.getElementById('dog-record-rename-open')!;
    const form = doc.getElementById('dog-record-rename-form')!;
    const input = doc.getElementById('dog-record-rename-input')!;
    const message = doc.getElementById('dog-record-rename-message')!;
    const save = allElements(form).find(el => el.tagName === 'BUTTON' && el.textContent === 'Save')!;

    rename.click();
    input.value = '   ';
    save.click();
    expect(form.hidden).toBe(false);
    expect(message.hidden).toBe(false);
    expect(message.textContent).toBe(DOG_NAME_MESSAGE);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(doc.activeElement).toBe(input);
    expect(loadCareer(store).kennel[0].name).toBe('Maggie');

    // Editing clears the stale error; duplicate name is rejected case-insensitively.
    input.value = 'boone';
    input.dispatchEvent(new Event('input'));
    expect(message.hidden).toBe(true);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    save.click();
    expect(form.hidden).toBe(false);
    expect(message.hidden).toBe(false);
    expect(message.textContent).toContain('already named Boone');
    expect(message.textContent).toContain('Choose a different name');
    expect(loadCareer(store).kennel[0].name).toBe('Maggie');

    // Saving trims and updates the selected stable dog only, refreshing the open dialog.
    input.value = '  Bella  ';
    input.dispatchEvent(new Event('input'));
    save.click();
    expect(form.hidden).toBe(true);
    expect(rename.hidden).toBe(false);
    expect(doc.activeElement).toBe(rename);
    expect(doc.getElementById('dog-record-dialog-title')?.textContent).toBe("Bella's field record");
    expect(dialog.textContent).toContain('Renamed to Bella.');
    expect(dialog.textContent).toContain('Days written as Maggie are included too.');
    expect(dialog.textContent).toContain('Handled its points cleanly.');
    expect(onRenamed).toHaveBeenCalledTimes(1);
    expect(onRenamed.mock.calls[0][0].kennel[0]).toMatchObject({ id: 'dog-1', name: 'Bella' });
    expect(onRenamed.mock.calls[0][0].kennel[1].name).toBe('Boone');
    const loaded = loadCareer(store);
    expect(loaded.kennel.map(d => ({ id: d.id, name: d.name }))).toEqual([
      { id: 'dog-1', name: 'Bella' }, { id: 'dog-2', name: 'Boone' }, { id: 'dog-3', name: 'Belle' },
    ]);
    expect(loaded.date).toEqual(familyCareer().date);
    expect(loaded.hunter).toEqual(familyCareer().hunter);
    expect(loaded.recentHunts!.find(row => row.huntNumber === 4)!.dogs[0]).toMatchObject({
      name: 'Maggie', dogId: 'dog-1', note: 'Relocated 1 running bird to a fresh point.',
    });
    expect(loaded.recentHunts!.find(row => row.huntNumber === 4)!.photo).toBe(PRINT);
    // Re-opening from the saved career still shows the old day and print.
    const second = new FakeDocument();
    vi.stubGlobal('document', second);
    openDogRecordDialog(loadCareer(store), 'dog-1', undefined, options);
    const reopened = second.getElementById('dog-record-dialog')!;
    expect(reopened.textContent).toContain("Bella's field record");
    expect(reopened.textContent).toContain("Maggie's first point came at South Gate");
    expect(reopened.textContent).toContain('Relocated 1 running bird to a fresh point.');
    expect(reopened.querySelectorAll('.dog-record-thumb-image').length).toBeGreaterThan(0);
    expect(reopened.querySelectorAll('.dog-record-print-save').length).toBeGreaterThan(0);
  });

  it('shows save failures inline without changing the stored/displayed name and retries successfully', () => {
    const store = memory();
    const career = familyCareer();
    expect(saveCareer(career, store)).toBe(true);
    const originalRaw = store.data['uplandin.career.v1'];
    const options = {
      onRename: (id: string, name: string) => {
        const result = saveDogRename(id, name, store);
        return result.ok ? { ok: true, career: result.career } : { ok: false, message: result.message };
      },
      onRenamed: vi.fn(),
    };
    const { doc, dialog } = mountDialog(options);
    doc.getElementById('dog-record-rename-open')!.click();
    const form = doc.getElementById('dog-record-rename-form')!;
    const input = doc.getElementById('dog-record-rename-input')!;
    const message = doc.getElementById('dog-record-rename-message')!;
    const save = allElements(form).find(el => el.tagName === 'BUTTON' && el.textContent === 'Save')!;
    input.value = 'Bella';
    store.failNextWrite = true;
    save.click();
    expect(form.hidden).toBe(false);
    expect(message.hidden).toBe(false);
    expect(message.textContent).toContain('That name didn’t save');
    expect(message.textContent).toContain('Maggie');
    expect(input.value).toBe('Bella');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(doc.activeElement).toBe(input);
    expect(doc.getElementById('dog-record-dialog-title')?.textContent).toBe("Maggie's field record");
    expect(store.data['uplandin.career.v1']).toBe(originalRaw);
    expect(loadCareer(store).kennel[0].name).toBe('Maggie');
    expect(options.onRenamed).not.toHaveBeenCalled();
    // Retry with the same draft succeeds.
    save.click();
    expect(form.hidden).toBe(true);
    expect(doc.getElementById('dog-record-dialog-title')?.textContent).toBe("Bella's field record");
    expect(message.hidden).toBe(true);
    expect(loadCareer(store).kennel[0].name).toBe('Bella');
    expect(options.onRenamed).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(true);
  });

  it('keeps the 120-character entry boundary and long existing names without truncation or unintended writes', () => {
    const saveOptions = (store: ReturnType<typeof memory>) => ({
      onRename: (id: string, name: string) => {
        const result = saveDogRename(id, name, store);
        return result.ok ? { ok: true, career: result.career } : { ok: false, message: result.message };
      },
      onRenamed: vi.fn(),
    });
    const base = familyCareer();

    // Normal entry boundary: maxLength matches the 1-120 rule and 120 chars save.
    const boundaryStore = memory();
    expect(saveCareer(base, boundaryStore)).toBe(true);
    const boundary = mountDialog(saveOptions(boundaryStore));
    const boundaryRename = boundary.doc.getElementById('dog-record-rename-open')!;
    const boundaryInput = boundary.doc.getElementById('dog-record-rename-input')!;
    const boundaryForm = boundary.doc.getElementById('dog-record-rename-form')!;
    const boundaryMessage = boundary.doc.getElementById('dog-record-rename-message')!;
    const boundarySave = allElements(boundaryForm).find(el => el.tagName === 'BUTTON' && el.textContent === 'Save')!;
    expect(boundaryInput.maxLength).toBe(-1);
    expect(boundaryInput.hasAttribute('maxlength')).toBe(false);
    boundaryRename.click();
    // No native truncation: an overlong entry stays visible and shows the
    // accessible form error immediately; shrinking back clears it.
    boundaryInput.value = 'B'.repeat(DOG_NAME_MAX_LENGTH + 1);
    boundaryInput.dispatchEvent(new Event('input'));
    expect(boundaryMessage.hidden).toBe(false);
    expect(boundaryMessage.textContent).toBe(DOG_NAME_MESSAGE);
    expect(boundaryInput.getAttribute('aria-invalid')).toBe('true');
    expect(boundaryInput.value).toHaveLength(DOG_NAME_MAX_LENGTH + 1);
    boundaryInput.value = 'B'.repeat(DOG_NAME_MAX_LENGTH);
    boundaryInput.dispatchEvent(new Event('input'));
    expect(boundaryMessage.hidden).toBe(true);
    expect(boundaryInput.hasAttribute('aria-invalid')).toBe(false);
    boundarySave.click();
    expect(boundaryForm.hidden).toBe(true);
    expect(loadCareer(boundaryStore).kennel[0].name).toBe('B'.repeat(DOG_NAME_MAX_LENGTH));
    vi.unstubAllGlobals();

    // 30-char old/imported name: full value shown, unchanged Save is a no-op.
    const thirty = 'Long Imported Hunting Dog Name'; // 30 chars
    expect(thirty).toHaveLength(30);
    const thirtyCareer: Career = { ...base, kennel: base.kennel.map(d => d.id === 'dog-1' ? { ...d, name: thirty } : d) };
    const thirtyStore = memory();
    expect(saveCareer(thirtyCareer, thirtyStore)).toBe(true);
    const thirtyWrites = thirtyStore.writes;
    const thirtyDialog = mountDialog(saveOptions(thirtyStore), thirtyCareer);
    thirtyDialog.doc.getElementById('dog-record-rename-open')!.click();
    const thirtyInput = thirtyDialog.doc.getElementById('dog-record-rename-input')!;
    const thirtyForm = thirtyDialog.doc.getElementById('dog-record-rename-form')!;
    expect(thirtyInput.value).toBe(thirty);
    const thirtySave = allElements(thirtyForm).find(el => el.tagName === 'BUTTON' && el.textContent === 'Save')!;
    thirtySave.click();
    expect(thirtyStore.writes).toBe(thirtyWrites);
    expect(thirtyForm.hidden).toBe(true);
    expect(thirtyDialog.doc.getElementById('dog-record-dialog-title')?.textContent).toBe(`${thirty}'s field record`);
    expect(loadCareer(thirtyStore).kennel[0].name).toBe(thirty);
    expect(thirtyDialog.dialog.textContent).toContain('Name unchanged.');
    vi.unstubAllGlobals();

    // Legacy name even longer than the 120 input limit: not truncated, unchanged
    // Save does not write/error; explicit overlong draft errors; valid 120 saves.
    const legacyName = 'L'.repeat(DOG_NAME_MAX_LENGTH + 10);
    const legacyCareer: Career = { ...base, kennel: base.kennel.map(d => d.id === 'dog-1' ? { ...d, name: legacyName } : d) };
    const legacyStore = memory();
    expect(saveCareer(legacyCareer, legacyStore)).toBe(true);
    const legacyWrites = legacyStore.writes;
    const legacyDialog = mountDialog(saveOptions(legacyStore), legacyCareer);
    legacyDialog.doc.getElementById('dog-record-rename-open')!.click();
    const legacyInput = legacyDialog.doc.getElementById('dog-record-rename-input')!;
    const legacyForm = legacyDialog.doc.getElementById('dog-record-rename-form')!;
    const legacyMessage = legacyDialog.doc.getElementById('dog-record-rename-message')!;
    const legacySave = allElements(legacyForm).find(el => el.tagName === 'BUTTON' && el.textContent === 'Save')!;
    expect(legacyInput.value).toBe(legacyName);
    expect(legacyInput.value).toHaveLength(legacyName.length);
    legacySave.click();
    expect(legacyForm.hidden).toBe(true);
    expect(legacyMessage.hidden).toBe(true);
    expect(legacyStore.writes).toBe(legacyWrites);
    expect(loadCareer(legacyStore).kennel[0].name).toBe(legacyName);
    expect(legacyDialog.doc.getElementById('dog-record-dialog-title')?.textContent).toBe(`${legacyName}'s field record`);
    legacyDialog.doc.getElementById('dog-record-rename-open')!.click();
    legacyInput.value = 'X'.repeat(DOG_NAME_MAX_LENGTH + 1);
    legacySave.click();
    expect(legacyForm.hidden).toBe(false);
    expect(legacyMessage.hidden).toBe(false);
    expect(legacyMessage.textContent).toBe(DOG_NAME_MESSAGE);
    expect(loadCareer(legacyStore).kennel[0].name).toBe(legacyName);
    legacyInput.value = 'Y'.repeat(DOG_NAME_MAX_LENGTH);
    legacyInput.dispatchEvent(new Event('input'));
    legacySave.click();
    expect(legacyForm.hidden).toBe(true);
    expect(loadCareer(legacyStore).kennel[0].name).toBe('Y'.repeat(DOG_NAME_MAX_LENGTH));
  });

  it('opens from the compact Field record entry and keeps the rename handler wired on both lead and bracemate entries', () => {
    const doc = new FakeDocument();
    vi.stubGlobal('document', doc);
    const store = memory();
    expect(saveCareer(familyCareer(), store)).toBe(true);
    const options = {
      onRename: (id: string, name: string) => {
        const result = saveDogRename(id, name, store);
        return result.ok ? { ok: true, career: result.career } : { ok: false, message: result.message };
      },
    };
    const entryButton = renderDogRecordEntry(familyCareer(), 'dog-2', options) as unknown as FakeElement;
    expect(entryButton.id).toBe('prep-dog-record-open');
    expect(entryButton.getAttribute('aria-label')).toBe("Open Boone's field record");
    doc.body.append(entryButton);
    entryButton.click();
    expect(doc.getElementById('dog-record-dialog')?.textContent).toContain("Boone's field record");
    expect(doc.getElementById('dog-record-rename-open')).toBeTruthy();
  });
});
