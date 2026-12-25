import { describe, expect, it, vi } from 'vitest';
import { addDogToKennel, emptyCareer, saveCareer, type StorageLike } from '../src/game/career';
import { createThreeHuntSetup, resolveThreeHuntChallenge } from '../src/game/gameplayMode';
import { HUNT_CHALLENGE_KEY } from '../src/game/huntChallenge';
import { careerPreparation } from '../src/game/huntPreparation';
import { mulberry32 } from '../src/game/math';
import { braceProgression, honorPracticeHref, loadedFieldShortcutHref, preparationChallenge, quickSecondDogHref, trainingReturnHref } from '../src/game/preparationFlow';
import { defaultQuickConfig, normalizeQuickConfig, saveQuickConfig } from '../src/game/quick';
import { OFFERED_REGIONS, regionAreas } from '../src/game/regions';
import { areaOpenerWeek } from '../src/game/season';
import { parseTraining } from '../src/game/training';

function memoryStorage(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  const storage: StorageLike = {
    getItem: key => data[key] ?? null,
    setItem: vi.fn((key: string, value: string) => { data[key] = value; }),
  };
  return { data, storage };
}

describe('preparation challenge rules', () => {
  it('keeps Loaded for Quick but maps any stored or explicit Loaded to Balanced for Career', () => {
    expect(preparationChallenge('quick', 'loaded')).toBe('loaded');
    expect(preparationChallenge('quick', 'relaxed')).toBe('relaxed');
    expect(preparationChallenge('career', 'loaded')).toBe('balanced');
    expect(preparationChallenge('career', 'wild')).toBe('wild');
    expect(preparationChallenge('career', 'unknown')).toBe('balanced');
  });

  it('keeps explicit Quick Loaded available and maps a stored Loaded preference to Balanced in a Career hunt', () => {
    const { storage } = memoryStorage({ [HUNT_CHALLENGE_KEY]: 'loaded' });
    expect(resolveThreeHuntChallenge('?play=quick', storage)).toBe('loaded');
    expect(resolveThreeHuntChallenge('?play=quick&challenge=loaded', storage)).toBe('loaded');
    expect(resolveThreeHuntChallenge('?play=career&area=quail-fields', storage)).toBe('balanced');
    expect(resolveThreeHuntChallenge('?play=career&area=quail-fields&challenge=loaded', storage)).toBe('balanced');
  });
});

describe('one-off Home Loaded field shortcut', () => {
  it.each([
    { name: 'shotgun', saved: { ...defaultQuickConfig(), areaId: 'sharptail-prairie', breedId: 'english-setter', level: 7, breed2Id: 'gsp', gunId: 'over-under', weather: 'frost' as const }, areaId: 'sharptail-prairie' },
    { name: 'goshawk', saved: normalizeQuickConfig({ ...defaultQuickConfig(), huntingMethod: 'goshawk', areaId: 'sharptail-prairie' }), areaId: 'sharptail-prairie' },
  ])('builds a Loaded shotgun URL for $name without changing the saved Quick setup or preference', ({ saved, areaId }) => {
    const { data, storage } = memoryStorage();
    saveQuickConfig(saved, storage);
    data[HUNT_CHALLENGE_KEY] = 'relaxed';
    const before = { ...data };
    const href = loadedFieldShortcutHref(saved);
    const url = new URL(href, 'https://game.test/');
    expect(url.pathname).toBe('/index3d.html');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ play: 'quick', method: 'shotgun', area: areaId, challenge: 'loaded', tod: 'morning', dog: 'generated' });
    expect(href).toMatch(/^\.\/index3d\.html\?/);
    expect(data).toEqual(before);
    expect(saved.huntingMethod).not.toBe('shotgun');
    const setup = createThreeHuntSetup(url.search, mulberry32(5), storage);
    expect(setup.launch).toEqual({ kind: 'quick' });
    expect(setup.area.id).toBe(areaId);
    expect(setup.challenge).toBe('loaded');
    expect(setup.hunt.huntingMethod).toBe('shotgun');
    expect(setup.quick?.huntingMethod).toBe('shotgun');
    expect(setup.quick?.areaId).toBe(areaId);
    expect(data).toEqual(before);
    // An ordinary Quick Hunt after the one-off visit still uses the saved method and preference.
    const ordinary = createThreeHuntSetup('?play=quick', mulberry32(5), storage);
    expect(ordinary.area.id).toBe(saved.areaId);
    expect(ordinary.hunt.huntingMethod).toBe(saved.huntingMethod ?? 'shotgun');
    expect(ordinary.challenge).toBe('relaxed');
    expect(data).toEqual(before);
  });

  it('keeps a plain default Quick setup launchable from the Home shortcut', () => {
    const href = loadedFieldShortcutHref(defaultQuickConfig());
    const url = new URL(href, 'https://game.test/');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ play: 'quick', method: 'shotgun', area: 'quail-fields', challenge: 'loaded', tod: 'morning', dog: 'generated' });
  });
});

describe('kennel links and brace progression', () => {
  it('keeps the Career brace gate at Hunter level 7 and counts remaining earned progression', () => {
    const fresh = emptyCareer();
    expect(braceProgression(fresh)).toEqual({ unlocked: false, hunterLevel: 1, unlockLevel: 7, remainingXp: 429 });
    const mid = { ...fresh, hunter: { ...fresh.hunter, level: 4, xp: 100 } };
    expect(braceProgression(mid)).toEqual({ unlocked: false, hunterLevel: 4, unlockLevel: 7, remainingXp: 329 });
    const near = { ...fresh, hunter: { ...fresh.hunter, level: 6, xp: 300 } };
    expect(braceProgression(near)).toEqual({ unlocked: false, hunterLevel: 6, unlockLevel: 7, remainingXp: 129 });
    // Saved level is authoritative, matching hunterCareerProgress for legacy saves.
    const legacy = { ...fresh, hunter: { ...fresh.hunter, level: 4, xp: Number.NaN } };
    expect(braceProgression(legacy).remainingXp).toBe(339);
    const unlocked = { ...fresh, hunter: { ...fresh.hunter, level: 7, xp: 429 } };
    expect(braceProgression(unlocked)).toEqual({ unlocked: true, hunterLevel: 7, unlockLevel: 7, remainingXp: 0 });
    const veteran = { ...fresh, hunter: { ...fresh.hunter, level: 9, xp: 2000 } };
    expect(braceProgression(veteran)).toEqual({ unlocked: true, hunterLevel: 9, unlockLevel: 7, remainingXp: 0 });
  });

  it('builds read-only Quick second-dog and Career Honor a point links with a reversible return', () => {
    const quick = new URL(quickSecondDogHref(), 'https://game.test/');
    expect(quick.pathname).toBe('/prepare3d.html');
    expect(Object.fromEntries(quick.searchParams)).toEqual({ mode: 'quick', step: 'dog', focus: 'second-dog' });

    const honor = new URL(honorPracticeHref('dog 2/3'), 'https://game.test/');
    expect(honor.pathname).toBe('/training3d.html');
    expect(honor.searchParams.get('mode')).toBe('career');
    expect(honor.searchParams.get('training')).toBe('honoring');
    expect(honor.searchParams.get('trainee')).toBe('dog 2/3');
    expect(honor.searchParams.get('step')).toBe('dog');
    expect(parseTraining(honor.search)).toMatchObject({ drill: 'honoring' });
    expect(trainingReturnHref('career', true)).toBe('./prepare3d.html?mode=career&step=dog');
    expect(trainingReturnHref('career', false)).toBe('./prepare3d.html?mode=career');
    expect(trainingReturnHref('quick', true)).toBe('./prepare3d.html?mode=quick&step=dog');
  });
});

describe('all offered home regions start at their real opener', () => {
  it('reports closed grounds and an explicit opener action for Southern Plains, Prairie Pothole and Great Basin', () => {
    const expected: Record<string, { weeks: number; opens: number[] }> = {
      'southern-plains': { weeks: 9, opens: [9] },
      'prairie-pothole': { weeks: 2, opens: [2, 2] },
      'great-basin': { weeks: 2, opens: [2] },
    };
    expect(OFFERED_REGIONS.map(region => region.id)).toEqual(Object.keys(expected));
    for (const region of OFFERED_REGIONS) {
      const areas = regionAreas(region);
      expect(areas.map(areaOpenerWeek)).toEqual(expected[region.id].opens);
      const career = { ...addDogToKennel(emptyCareer(), 'Sage', 'gsp').career, homeRegionId: region.id };
      expect(career.date).toEqual({ season: 1, week: 0 });
      const prep = careerPreparation(career);
      expect(prep.calendarAction).toMatchObject({ kind: 'opener', weeks: expected[region.id].weeks });
      expect(prep.calendarAction?.label).toMatch(/^Skip to the opener · /);
      for (const home of prep.areas.filter(area => area.isHome)) {
        expect(home).toMatchObject({ accessible: true, open: false, selectable: false });
        expect(home.reason).toMatch(/^Season opens /);
      }
    }
  });
});
