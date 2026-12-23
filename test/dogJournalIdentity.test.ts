import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import {
  addDogToKennel,
  emptyCareer,
  loadCareer,
  nextDogId,
  rollToNextSeason,
  saveCareer,
  setHomeRegion,
  type Career,
  type StorageLike,
} from '../src/game/career';
import { buildDogRecord } from '../src/game/dogRecord';
import { sanitizeHuntJournal, type CareerJournalEntry } from '../src/game/huntJournal';
import { settleCareerHunt } from '../src/game/huntResults';
import { mulberry32 } from '../src/game/math';
import { applySaveDetailed, exportSaveResult, parseSave } from '../src/game/saveFile';
import { createHunt } from '../src/game/state';

const entry = (huntNumber: number, change: Partial<CareerJournalEntry> = {}): CareerJournalEntry => ({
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

function kennelPair() {
  const lead = addDogToKennel(setHomeRegion(emptyCareer(), 'southern-plains'), 'Maggie', 'english-setter');
  const mate = addDogToKennel(lead.career, 'Boone', 'gsp');
  return {
    lead: lead.dog,
    mate: mate.dog,
    career: { ...mate.career, activeDogId: lead.dog.id, braceDogId: mate.dog.id },
  };
}

describe('stable kennel ids for journal attribution', () => {
  it('allocates unique permanent ids through retirement, adoption and sparse legacy kennels', () => {
    const first = addDogToKennel(emptyCareer(), 'Belle', 'english-setter');
    const second = addDogToKennel(first.career, 'Scout', 'gsp');
    expect([first.dog.id, second.dog.id]).toEqual(['dog-1', 'dog-2']);

    // Retirement keeps the dog in the kennel record, so its id stays reserved.
    const retiring: Career = {
      ...second.career,
      date: { season: 1, week: 22 },
      kennel: second.career.kennel.map(dog => dog.id === first.dog.id ? { ...dog, lastSeason: 1 } : dog),
    };
    const rolled = rollToNextSeason(retiring);
    expect(rolled.kennel.find(dog => dog.id === first.dog.id)?.retiredSeason).toBe(1);
    const adopted = addDogToKennel(rolled, 'Pip', 'gsp');
    expect(adopted.dog.id).toBe('dog-3');
    expect(adopted.career.kennel.map(dog => dog.id)).toEqual(['dog-1', 'dog-2', 'dog-3']);

    // Legacy or imported kennels with sparse/out-of-order ids never collide.
    const sparse: Career = { ...emptyCareer(), kennel: [{ ...second.dog, id: 'dog-2' }] };
    expect(nextDogId(sparse)).toBe('dog-3');
    const addedSparse = addDogToKennel(sparse, 'New Dog', 'gsp');
    expect(addedSparse.dog.id).toBe('dog-3');
    expect(new Set(addedSparse.career.kennel.map(dog => dog.id)).size).toBe(2);
    const gaps: Career = { ...emptyCareer(), kennel: [{ ...first.dog, id: 'dog-1' }, { ...second.dog, id: 'dog-3' }] };
    expect(nextDogId(gaps)).toBe('dog-4');
  });

  it('writes stable ids for settled dogs and brace partners without changing accounting', () => {
    const { career } = kennelPair();
    const hunt = createHunt(getArea('quail-fields'), mulberry32(5));
    hunt.dogWork[0] = { pointFlushes: 1, retrieves: 1, downedOverPoint: 0 };
    hunt.dogWork[1] = { pointFlushes: 2, retrieves: 0, downedOverPoint: 0 };
    const result = settleCareerHunt(career, hunt, [career.kennel[0], career.kennel[1]]);
    const record = result.career.recentHunts![0];
    expect(record.dogs.map(dog => ({ name: dog.name, dogId: dog.dogId }))).toEqual([
      { name: 'Maggie', dogId: 'dog-1' },
      { name: 'Boone', dogId: 'dog-2' },
    ]);
    expect(result.dogAwards.map(award => award.gained)).toEqual([3, 4]);
    expect(result.career.kennel.map(dog => dog.xp)).toEqual([3, 4]);

    // Renames after settlement still attach the day and its bracemate.
    const renamed: Career = {
      ...result.career,
      kennel: result.career.kennel.map(dog => dog.id === 'dog-1' ? { ...dog, name: 'Maggie II' }
        : dog.id === 'dog-2' ? { ...dog, name: 'Boone II' } : dog),
    };
    const leadRecord = buildDogRecord(renamed, 'dog-1');
    const mateRecord = buildDogRecord(renamed, 'dog-2');
    expect(leadRecord.days.map(day => day.huntNumber)).toEqual([1]);
    expect(leadRecord.days[0].partner?.name).toBe('Boone');
    expect(leadRecord.scope.formerName).toBe('Maggie');
    expect(mateRecord.days.map(day => day.huntNumber)).toEqual([1]);
    expect(mateRecord.days[0].partner?.name).toBe('Maggie');
    expect(mateRecord.scope.formerName).toBe('Boone');
  });

  it('prefers valid explicit ids across renames and never falls back on unknown or mismatched ids', () => {
    const { career } = kennelPair();
    const history: Career = {
      ...career,
      hunts: 4,
      recentHunts: [
        entry(4, { dogs: [{ name: 'Pup', breedId: 'english-setter', dogId: 'dog-1', note: 'Renamed day.' }] }),
        entry(3, { dogs: [{ name: 'Maggie', breedId: 'english-setter', dogId: 'dog-2', note: 'Other dog, same name.' }] }),
        entry(2, { dogs: [{ name: 'Maggie', breedId: 'english-setter', dogId: 'dog-999', note: 'Unknown id.' }] }),
        entry(1, { dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'Older id-less note.' }] }),
      ],
    };
    const maggie = buildDogRecord(history, 'dog-1');
    expect(maggie.days.map(day => day.huntNumber)).toEqual([4, 1]);
    expect(maggie.days.find(day => day.huntNumber === 4)?.note).toBe('Renamed day.');
    expect(maggie.scope.formerName).toBe('Pup');
    expect(maggie.scope.ambiguousEntries).toBe(0);

    const boone = buildDogRecord(history, 'dog-2');
    expect(boone.days.map(day => day.huntNumber)).toEqual([3]);
    expect(boone.days[0].note).toBe('Other dog, same name.');
    expect(boone.scope.formerName).toBe('Maggie');
    // Neither unknown nor mismatched ids leak into the wrong record.
    expect(boone.days.some(day => day.huntNumber === 2 || day.huntNumber === 4)).toBe(false);
  });

  it('keeps explicit ids decisive with duplicate names while old id-less days stay conservative', () => {
    const first = addDogToKennel(emptyCareer(), 'Sage', 'gsp');
    const second = addDogToKennel(first.career, 'Sage', 'gsp');
    const career: Career = {
      ...second.career,
      hunts: 3,
      recentHunts: [
        entry(3, { dogs: [{ name: 'Sage', breedId: 'gsp', dogId: 'dog-1', note: 'Lead day.' }] }),
        entry(2, { dogs: [{ name: 'Sage', breedId: 'gsp', dogId: 'dog-2', note: 'Second day.' }] }),
        entry(1, { dogs: [{ name: 'Sage', breedId: 'gsp', note: 'Legacy ambiguous day.' }] }),
      ],
    };
    const lead = buildDogRecord(career, 'dog-1');
    const mate = buildDogRecord(career, 'dog-2');
    expect(lead.days.map(day => day.huntNumber)).toEqual([3]);
    expect(mate.days.map(day => day.huntNumber)).toEqual([2]);
    expect(lead.days[0].note).toBe('Lead day.');
    expect(mate.days[0].note).toBe('Second day.');
    expect(lead.scope.ambiguousEntries).toBe(1);
    expect(mate.scope.ambiguousEntries).toBe(1);
    expect(lead.scope.nameCollision).toBe(true);

    // With only explicit ids, the shared name is no longer ambiguous.
    const explicitOnly: Career = { ...career, recentHunts: career.recentHunts!.slice(0, 2) };
    expect(buildDogRecord(explicitOnly, 'dog-1').scope.ambiguousEntries).toBe(0);
    expect(buildDogRecord(explicitOnly, 'dog-2').scope.ambiguousEntries).toBe(0);
  });

  it('drops malformed identity entries, skips duplicate-id entries and keeps unique first-point history', () => {
    for (const bad of [42, null, {}, ['dog-1']]) {
      const cleaned = sanitizeHuntJournal([entry(2, {
        dogs: [{ name: 'Maggie', breedId: 'english-setter', dogId: bad as unknown as string, note: 'Must not fall back by name.' }],
      })]);
      expect(cleaned).toEqual([]);
    }
    // A malformed id on either brace slot drops the ambiguous day rather than
    // crediting the valid-looking name or partner.
    const mixed = sanitizeHuntJournal([entry(1, {
      dogs: [
        { name: 'Maggie', breedId: 'english-setter', dogId: 'dog-1', note: 'Valid id.' },
        { name: 'Boone', breedId: 'gsp', dogId: 42 as unknown as string, note: 'Bad partner id.' },
      ],
    })]);
    expect(mixed).toEqual([]);
    // Unlike a malformed field, any string id is legal under old save
    // validation and must survive the snapshot round trip.
    const broadId = sanitizeHuntJournal([entry(1, {
      dogs: [{ name: 'Maggie', breedId: 'english-setter', dogId: 'legacy dog #1', note: 'Broad id.' }],
    })])[0];
    expect(broadId.dogs[0].dogId).toBe('legacy dog #1');

    const { career } = kennelPair();
    const duplicateId: Career = {
      ...career,
      hunts: 1,
      recentHunts: [entry(1, {
        dogs: [
          { name: 'Maggie', breedId: 'english-setter', dogId: 'dog-1' },
          { name: 'Boone', breedId: 'gsp', dogId: 'dog-1' },
        ],
      })],
    };
    const duplicateRecord = buildDogRecord(duplicateId, 'dog-1');
    expect(duplicateRecord.days).toEqual([]);
    expect(duplicateRecord.scope.ambiguousEntries).toBe(1);

    const firstPointCareer: Career = {
      ...career,
      hunts: 2,
      kennel: [{ ...career.kennel[0], firstPoint: { huntNumber: 1, areaId: 'quail-fields', season: 1 } }, career.kennel[1]],
      recentHunts: [
        entry(2, { dogs: [{ name: 'Maggie', breedId: 'english-setter', dogId: 'dog-1', note: 'After rename.' }] }),
        entry(1, {
          dogs: [{ name: 'Pup', breedId: 'english-setter', milestone: 'first-point', note: 'Old first point.' }],
        }),
      ],
    };
    const firstRecord = buildDogRecord(firstPointCareer, 'dog-1');
    expect(firstRecord.days.map(day => day.huntNumber)).toEqual([2, 1]);
    expect(firstRecord.firstPoint?.day?.huntNumber).toBe(1);
    expect(firstRecord.scope.formerName).toBe('Pup');
  });

  it('round-trips new ids and legacy days through save, export, import and the field record', () => {
    const { career } = kennelPair();
    const older = entry(10, { dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'Older note.' }] });
    const before: Career = { ...career, hunts: 10, recentHunts: [older] };
    const hunt = createHunt(getArea('quail-fields'), mulberry32(9));
    hunt.dogWork[0] = { pointFlushes: 1, retrieves: 1, downedOverPoint: 0 };
    hunt.dogWork[1] = { pointFlushes: 2, retrieves: 0, downedOverPoint: 0 };
    const settled = settleCareerHunt(before, hunt, [before.kennel[0], before.kennel[1]]);
    expect(settled.career.recentHunts![0].dogs.map(dog => dog.dogId)).toEqual(['dog-1', 'dog-2']);
    expect(settled.career.recentHunts![1]).toEqual(older);
    expect(settled.career.recentHunts![1].dogs[0]).not.toHaveProperty('dogId');

    const store = memory();
    expect(saveCareer(settled.career, store)).toBe(true);
    const reloaded = loadCareer(store);
    expect(reloaded).toEqual(settled.career);
    expect(reloaded.recentHunts![0].dogs.map(dog => dog.dogId)).toEqual(['dog-1', 'dog-2']);
    expect(reloaded.recentHunts![1].dogs[0]).not.toHaveProperty('dogId');

    const exported = exportSaveResult(store, new Date('2026-12-22T00:00:00Z'));
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const parsed = parseSave(JSON.stringify(exported.save));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const fresh = memory();
    expect(applySaveDetailed(parsed.save, fresh).ok).toBe(true);
    const imported = loadCareer(fresh);
    expect(imported).toEqual(settled.career);
    const leadRecord = buildDogRecord(imported, 'dog-1');
    expect(leadRecord.days.map(day => day.huntNumber)).toEqual([11, 10]);
    expect(leadRecord.days[0].partner?.name).toBe('Boone');
    expect(leadRecord.days[1].note).toBe('Older note.');
    expect(buildDogRecord(imported, 'dog-2').days[0].partner?.name).toBe('Maggie');

    // An older save/export without dogIds still validates, and malformed ids
    // are removed from the entry without costing the record.
    const olderSave = { ...exported.save, career: { ...exported.save.career, recentHunts: [older] } };
    const oldRead = parseSave(JSON.stringify(olderSave));
    expect(oldRead.ok).toBe(true);
    if (oldRead.ok) expect(oldRead.save.career.recentHunts![0].dogs[0]).not.toHaveProperty('dogId');
    const damaged = {
      ...exported.save,
      career: {
        ...exported.save.career,
        recentHunts: exported.save.career.recentHunts!.map((row, index) => index === 0
          ? { ...row, dogs: row.dogs.map((dog, dogIndex) => dogIndex === 0 ? { ...dog, dogId: 42 } : dog) }
          : row),
      },
    };
    const damagedRead = parseSave(JSON.stringify(damaged));
    expect(damagedRead.ok).toBe(true);
    if (damagedRead.ok) {
      // The malformed new entry is dropped rather than falling back to the
      // dog's name; the untouched older id-less note remains valid.
      expect(damagedRead.save.career.recentHunts).toHaveLength(1);
      expect(damagedRead.save.career.recentHunts![0].huntNumber).toBe(10);
      expect(damagedRead.save.career.recentHunts![0].dogs[0]).not.toHaveProperty('dogId');
      expect(damagedRead.save.career.recentHunts![0].dogs[0].note).toBe('Older note.');
    }
  });

  it('reproduces the import/adopt edge and reserves retained journal ids as well as kennel ids', () => {
    const lead = addDogToKennel(emptyCareer(), 'Maggie', 'english-setter');
    const ghost = entry(4, { dogs: [{ name: 'Ghost', breedId: 'gsp', dogId: 'dog-2', note: 'Unknown dog day.' }] });
    const raw: Career = { ...lead.career, hunts: 1, recentHunts: [ghost] };
    const store = memory();
    expect(saveCareer(raw, store)).toBe(true);
    const exported = exportSaveResult(store, new Date('2026-12-22T00:00:00Z'));
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const parsed = parseSave(JSON.stringify(exported.save));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const fresh = memory();
    expect(applySaveDetailed(parsed.save, fresh).ok).toBe(true);
    const imported = loadCareer(fresh);
    expect(imported.kennel.map(dog => dog.id)).toEqual(['dog-1']);
    expect(imported.recentHunts![0].dogs[0].dogId).toBe('dog-2');
    const adopted = addDogToKennel(imported, 'New Dog', 'gsp');
    expect(adopted.dog.id).toBe('dog-3');
    expect(adopted.career.kennel.map(dog => dog.id)).toEqual(['dog-1', 'dog-3']);
    expect(buildDogRecord(adopted.career, 'dog-3').days).toEqual([]);
    expect(buildDogRecord(adopted.career, 'dog-1').days).toEqual([]);

    const sparse: Career = {
      ...emptyCareer(),
      kennel: [{ ...lead.dog, id: 'dog-3' }],
      activeDogId: 'dog-3',
      recentHunts: [ghost, entry(3, { dogs: [{ name: 'Other', breedId: 'english-setter', dogId: 'dog-2' }] })],
    };
    expect(nextDogId(sparse)).toBe('dog-4');
    const adoptedSparse = addDogToKennel(sparse, 'Sparse New Dog', 'english-setter');
    expect(adoptedSparse.dog.id).toBe('dog-4');
    // Normal allocation is unchanged when no id is occupied.
    const normal = addDogToKennel(emptyCareer(), 'Normal', 'gsp');
    expect(normal.dog.id).toBe('dog-1');
    expect(addDogToKennel(normal.career, 'Normal Two', 'gsp').dog.id).toBe('dog-2');
  });

  it('keeps broad imported kennel ids through settlement, save/export/import and record attribution', () => {
    const added = addDogToKennel(emptyCareer(), 'Maggie', 'english-setter');
    const importedId = 'legacy dog #1';
    const career: Career = {
      ...added.career,
      kennel: [{ ...added.dog, id: importedId }],
      activeDogId: importedId,
      hunts: 0,
    };
    const store = memory();
    expect(saveCareer(career, store)).toBe(true);
    const exported = exportSaveResult(store, new Date('2026-12-22T00:00:00Z'));
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const parsed = parseSave(JSON.stringify(exported.save));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const fresh = memory();
    expect(applySaveDetailed(parsed.save, fresh).ok).toBe(true);
    const imported = loadCareer(fresh);
    expect(imported.kennel[0].id).toBe(importedId);
    expect(imported.activeDogId).toBe(importedId);

    const hunt = createHunt(getArea('quail-fields'), mulberry32(14));
    hunt.dogWork[0] = { pointFlushes: 1, retrieves: 1, downedOverPoint: 0 };
    const settled = settleCareerHunt(imported, hunt, [imported.kennel[0]]);
    expect(settled.career.recentHunts![0].dogs[0].dogId).toBe(importedId);
    const renamed: Career = {
      ...settled.career,
      kennel: settled.career.kennel.map(dog => ({ ...dog, name: 'Maggie II' })),
    };
    const record = buildDogRecord(renamed, importedId);
    expect(record.days).toHaveLength(1);
    expect(record.days[0].note).toBe('A steady day’s work.');
    expect(record.scope.formerName).toBe('Maggie');

    const roundTripStore = memory();
    saveCareer(renamed, roundTripStore);
    const exportedAgain = exportSaveResult(roundTripStore, new Date('2026-12-22T00:00:00Z'));
    expect(exportedAgain.ok).toBe(true);
    if (!exportedAgain.ok) return;
    const parsedAgain = parseSave(JSON.stringify(exportedAgain.save));
    expect(parsedAgain.ok).toBe(true);
    if (!parsedAgain.ok) return;
    const secondStore = memory();
    expect(applySaveDetailed(parsedAgain.save, secondStore).ok).toBe(true);
    const secondImport = loadCareer(secondStore);
    expect(secondImport.recentHunts![0].dogs[0].dogId).toBe(importedId);
    expect(buildDogRecord(secondImport, importedId).days).toHaveLength(1);
  });

  it('never credits malformed ids or a reused first-point name to another dog', () => {
    const { career } = kennelPair();
    const malformed: Career = {
      ...career,
      hunts: 1,
      recentHunts: [entry(3, { dogs: [{ name: 'Maggie', breedId: 'english-setter', dogId: 42 as unknown as string, note: 'Bad id.' }] })],
    };
    expect(buildDogRecord(malformed, 'dog-1').days).toEqual([]);
    expect(buildDogRecord(malformed, 'dog-2').days).toEqual([]);

    const lead = addDogToKennel(emptyCareer(), 'Maggie', 'english-setter');
    const reused = addDogToKennel(lead.career, 'Pup', 'english-setter');
    const legacyNames: Career = {
      ...reused.career,
      hunts: 3,
      kennel: [
        { ...reused.career.kennel[0], firstPoint: { huntNumber: 1, areaId: 'quail-fields', season: 1 } },
        reused.career.kennel[1],
      ],
      recentHunts: [
        entry(3, { dogs: [{ name: 'Maggie', breedId: 'english-setter', note: 'Current name.' }] }),
        entry(2, { dogs: [{ name: 'Pup', breedId: 'english-setter', note: 'Older note.' }] }),
        entry(1, { dogs: [{ name: 'Pup', breedId: 'english-setter', milestone: 'first-point', note: 'Old first point.' }] }),
      ],
    };
    const original = buildDogRecord(legacyNames, 'dog-1');
    const later = buildDogRecord(legacyNames, 'dog-2');
    expect(original.days.map(day => day.huntNumber)).toEqual([3]);
    expect(original.firstPoint?.day).toBeNull();
    expect(later.days).toEqual([]);
    expect(original.scope.ambiguousEntries).toBe(2);
    expect(later.scope.ambiguousEntries).toBe(2);

    const explicitFirstPoint: Career = {
      ...legacyNames,
      recentHunts: [
        entry(2, { dogs: [{ name: 'Pup', breedId: 'english-setter', dogId: 'dog-1', milestone: 'first-point', note: 'Old first point.' }] }),
        entry(1, { dogs: [{ name: 'Pup', breedId: 'english-setter', dogId: 'dog-1', note: 'Older note.' }] }),
      ],
    };
    expect(buildDogRecord(explicitFirstPoint, 'dog-1').days.map(day => day.huntNumber)).toEqual([2, 1]);
    expect(buildDogRecord(explicitFirstPoint, 'dog-2').days).toEqual([]);
  });
});
