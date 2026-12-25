import { describe, expect, it } from 'vitest';
import { CAREER_KEY, emptyCareer, type StorageLike } from '../src/game/career';
import { createThreeHuntSetup } from '../src/game/gameplayMode';
import { DEFAULT_HAWK_NAME, HAWK_KEY, OUTINGS_PER_SEASON, beginOuting, craftWord, hawkAbility, hawkCraft, hawkFitness, hawkMonth, hawkName,
  lifetimeTally, loadHawk, newHawk, normalizeHawkSetting, outingNotes, recordFlight, saveHawk, seasonFinished, type HawkRecord } from '../src/game/hawkSeason';
import { defaultQuickConfig, QUICK_KEY } from '../src/game/quick';
import { applySave, exportSave, parseSave } from '../src/game/saveFile';
import { mulberry32 } from '../src/game/math';

const memory = (entries: Record<string, string> = {}): StorageLike & { data: Record<string, string> } => ({
  data: { ...entries }, getItem(key) { return this.data[key] ?? null; }, setItem(key, value) { this.data[key] = value; },
});
const flown = (record: HawkRecord, species: string, flights: number, catches: number) => {
  for (let i = 0; i < flights; i++) record = recordFlight(record, species, i < catches);
  return record;
};
const hunts = (record: HawkRecord, n: number) => { for (let i = 0; i < n; i++) record = beginOuting(record); return record; };

describe('the goshawk’s season', () => {
  it('grows with every flight, and learns most from a catch', () => {
    let hawk = newHawk(), was = hawkAbility(hawk, 'bobwhite');
    for (let i = 0; i < 40; i++) {
      hawk = recordFlight(hawk, 'bobwhite', i % 2 === 0);
      const now = hawkAbility(hawk, 'bobwhite');
      expect(now.sprintSeconds).toBeGreaterThan(was.sprintSeconds);
      expect(now.reaction).toBeLessThan(was.reaction);
      expect(now.commitTurn).toBeGreaterThan(was.commitTurn);
      was = now;
    }
    expect(hawkCraft(flown(newHawk(), 'bobwhite', 4, 4), 'bobwhite')).toBeGreaterThan(hawkCraft(flown(newHawk(), 'bobwhite', 4, 0), 'bobwhite'));
  });

  it('learns one bird at a time, with a little carried to the others', () => {
    const hawk = flown(newHawk(), 'bobwhite', 12, 8);
    expect(hawkCraft(hawk, 'chukar')).toBeGreaterThan(0);
    expect(hawkCraft(hawk, 'chukar')).toBeLessThan(hawkCraft(hawk, 'bobwhite') * .5);
    expect(craftWord(hawk, 'chukar')).toBe('Never flown at');
    expect(craftWord(hawk, 'bobwhite')).toBe('Made');
  });

  it('runs October to January, three hunts a month, then moults fitness away and keeps the lessons', () => {
    const months = Array.from({ length: OUTINGS_PER_SEASON }, (_, n) => hawkMonth(hunts(newHawk(), n)));
    expect(months).toEqual(['October', 'October', 'October', 'November', 'November', 'November', 'December', 'December', 'December', 'January', 'January', 'January']);
    const old = flown(hunts(newHawk(), OUTINGS_PER_SEASON), 'bobwhite', 20, 10);
    expect(seasonFinished(old)).toBe(true); expect(hawkMonth(old)).toBe('October');
    const next = beginOuting(old);
    expect(next.season).toEqual({ year: 2, outings: 1, flights: 0, catches: 0 });
    expect(next.past).toEqual([{ year: 1, outings: OUTINGS_PER_SEASON, flights: 20, catches: 10 }]);
    expect(hawkFitness(next)).toBe(0); expect(hawkCraft(next, 'bobwhite')).toBe(hawkCraft(old, 'bobwhite'));
    expect(hawkAbility(next, 'bobwhite').sprintSeconds).toBeGreaterThan(hawkAbility(newHawk(), 'bobwhite').sprintSeconds);
    expect(lifetimeTally(next)).toEqual({ flights: 20, catches: 10 });
  });

  it('tells the handler what changed, and says nothing when the hawk never left the fist', () => {
    const before = newHawk('Juno'), after = recordFlight(beginOuting(before), 'bobwhite', true);
    expect(outingNotes(before, before)).toEqual([]);
    expect(outingNotes(before, after)).toEqual(['Juno took a first northern bobwhite.', 'Season 1: 1 bird from 1 flight. 11 hunts left.']);
    const last = hunts(newHawk(), OUTINGS_PER_SEASON);
    expect(outingNotes(hunts(newHawk(), OUTINGS_PER_SEASON - 1), last).at(-1)).toMatch(/^Season 1 is over/);
  });
});

describe('the hawk’s record', () => {
  it('survives a round trip, and anything damaged comes back sound', () => {
    const storage = memory(), hawk = flown(hunts(newHawk('Juno'), 3), 'chukar', 5, 2);
    expect(loadHawk(storage)).toEqual(newHawk());
    expect(saveHawk(hawk, storage)).toBe(true); expect(loadHawk(storage)).toEqual(hawk);
    for (const bad of ['', '{', 'null', '[]', '{"version":2}', '7']) expect(loadHawk(memory({ [HAWK_KEY]: bad }))).toEqual(newHawk());
    const odd = loadHawk(memory({ [HAWK_KEY]: JSON.stringify({ version: 1, name: '  ', season: { year: -4, outings: 99, flights: 3, catches: 9 },
      past: 'x', quarry: { chukar: { flights: 2, catches: 50 }, dodo: { flights: 9, catches: 9 }, hun: null } }) }));
    expect(odd).toEqual({ version: 1, name: DEFAULT_HAWK_NAME, season: { year: 1, outings: OUTINGS_PER_SEASON, flights: 3, catches: 3 },
      past: [], quarry: { chukar: { flights: 2, catches: 2 } } });
    expect(hawkName('  Old   Tom ')).toBe('Old Tom'); expect(hawkName('x'.repeat(80))).toHaveLength(24);
    const full: StorageLike = { getItem: () => null, setItem: () => { throw new Error('full'); } };
    expect(saveHawk(hawk, full)).toBe(false);
  });

  it('travels in a save file beside the career, and a bad copy is left out', () => {
    const hawk = flown(hunts(newHawk('Juno'), 2), 'hun', 4, 1);
    const device = memory({ [CAREER_KEY]: JSON.stringify(emptyCareer()), [HAWK_KEY]: JSON.stringify(hawk) });
    const read = parseSave(JSON.stringify(exportSave(device)));
    expect(read.ok).toBe(true); if (!read.ok) return;
    const fresh = memory(); applySave(read.save, fresh);
    expect(loadHawk(fresh)).toEqual(hawk);
    expect(normalizeHawkSetting('{"version":9}')).toBeNull(); expect(normalizeHawkSetting('x'.repeat(9000))).toBeNull();
  });

  it('sets the month of the next real hunt, and never the drill’s or a shotgun’s', () => {
    const december = JSON.stringify(hunts(newHawk(), 6));
    const storage = memory({ [HAWK_KEY]: december, [QUICK_KEY]: JSON.stringify({ ...defaultQuickConfig(), areaId: 'sharptail-prairie' }) }), before = { ...storage.data };
    const setup = (search: string) => createThreeHuntSetup(search, mulberry32(4), storage);
    expect(setup('?play=quick&method=goshawk').month).toBe('December');
    expect(setup('?play=quick&method=goshawk&month=October').month).toBe('October');
    expect(setup('?play=quick&method=goshawk&practice=slip').month).not.toBe('December');
    expect(setup('?play=quick').month).not.toBe('December');
    expect(storage.data).toEqual(before);
  });
});
