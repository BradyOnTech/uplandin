import { beforeEach, describe, expect, it } from 'vitest';
import { addDogToKennel, emptyCareer, saveCareer, type StorageLike } from '../src/game/career';
import { resetBirdIdsForTest } from '../src/game/birds';
import { getBreed } from '../src/game/breeds';
import type { Condition } from '../src/game/conditions';
import type { DogRange } from '../src/game/dogRange';
import { Dog } from '../src/game/dog';
import {
  build3DHuntHref,
  createThreeHuntSetup,
  parseDropPointId,
  parseHuntLaunch,
  resolveThreeHuntArea,
  resolveThreeHuntChallenge,
  resolveThreeHuntProfile,
} from '../src/game/gameplayMode';
import { HUNT_ASSISTS_KEY, resolveHuntAssists, type AssistPreset } from '../src/game/huntAssists';
import { HuntSimulation } from '../src/game/huntSimulation';
import { nextHuntUrl } from '../src/game/huntSeed';
import { mulberry32 } from '../src/game/math';
import { QUICK_KEY, saveQuickConfig, type QuickConfig } from '../src/game/quick';
import {
  SIGNATURE_HUNT_BLEMISH_LABELS,
  SIGNATURE_HUNT_IDS,
  SIGNATURE_HUNT_VERDICT_LABELS,
  buildSignatureHuntHunt,
  canonicalSignatureHuntUrl,
  getSignatureHunt,
  isSignatureHuntId,
  parseSignatureHuntId,
  scoreSignatureHunt,
  signatureHuntQuery,
  signatureHuntQuickConfig,
  signatureHuntSummary,
  validateSignatureHunt,
  type SignatureHunt,
  type SignatureHuntId,
} from '../src/game/signatureHunt';
import { endFieldSession, type HuntState } from '../src/game/state';
import type { HuntTime } from '../src/game/timeOfDay';
import type { Vec2 } from '../src/game/types';
import type { WindStrength } from '../src/game/wind';
import { PROPERTY_PX_TO_M } from '../src/game/worldUnits';

const CARD = '?play=quick&card=home-place';
const QUICK: QuickConfig = {
  huntingMethod: 'shotgun', breedId: 'english-setter', level: 7, areaId: 'quail-fields', wind: 'strong',
  gunId: 'over-under', gearTier: 2, breed2Id: 'none', weather: 'rain',
};

function memoryStorage(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  const writes: [string, string][] = [];
  const storage: StorageLike = {
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => { writes.push([key, value]); data[key] = value; },
  };
  return { data, writes, storage };
}

function cardSetup(search = CARD, storage: StorageLike | null = null, rng = () => { throw new Error('card setup consumed caller rng'); }) {
  resetBirdIdsForTest();
  return createThreeHuntSetup(search, rng, storage);
}

function cleanHunt(): HuntState {
  resetBirdIdsForTest();
  const hunt = createThreeHuntSetup(CARD, mulberry32(1), null).hunt;
  retrieveRoosters(hunt, 3);
  expect(endFieldSession(hunt)).toBe(true);
  return hunt;
}

function retrieveRoosters(hunt: HuntState, count: number): void {
  const roosters = hunt.birds.filter((bird) => bird.sex === 'rooster' && bird.state === 'hidden').slice(0, count);
  expect(roosters).toHaveLength(count);
  for (const bird of roosters) bird.state = 'retrieved';
}

describe('signature hunt definition and public selection', () => {
  beforeEach(() => resetBirdIdsForTest());

  it('selects only the known card through a quick launch URL', () => {
    expect(SIGNATURE_HUNT_IDS).toEqual(['home-place']);
    expect(isSignatureHuntId('home-place')).toBe(true);
    expect(isSignatureHuntId('retired-card')).toBe(false);
    expect(isSignatureHuntId(null)).toBe(false);
    expect(parseSignatureHuntId(CARD)).toBe('home-place');
    expect(parseSignatureHuntId(`?${signatureHuntQuery('home-place')}`)).toBe('home-place');
    for (const search of [
      '?card=home-place', '?play=career&area=pheasant-coverts&card=home-place', '?play=quick&card=unknown',
      '?play=quick&card=home-place&method=goshawk', '?play=quick&method=shotgun&card=home-place',
      '?play=quick&training=marked-retrieve&card=home-place', '?play=quick&practice=slip&card=home-place',
    ]) expect(parseSignatureHuntId(search), search).toBeNull();
    expect(parseHuntLaunch(CARD)).toEqual({ kind: 'quick', card: 'home-place' });
    expect(parseHuntLaunch('?play=quick&card=unknown')).toEqual({ kind: 'quick' });
    expect(parseHuntLaunch('?play=career&area=pheasant-coverts&card=home-place')).toEqual({ kind: 'career', areaId: 'pheasant-coverts' });
  });

  it('builds and canonicalises pinned replay URLs without overriding presentation choices', () => {
    const query = 'play=quick&card=home-place&seed=3520&tod=morning&assists=seasoned&range=medium';
    expect(signatureHuntQuery('home-place')).toBe(query);
    expect(build3DHuntHref({ kind: 'quick', card: 'home-place' }, 'south-gate')).toBe(`./index3d.html?${query}`);
    expect(build3DHuntHref({ kind: 'quick', card: 'gone' as SignatureHuntId }, 'south-gate')).toBe('./index3d.html?play=quick&drop=south-gate');
    const canonical = canonicalSignatureHuntUrl(
      'https://example.test/index3d.html?play=quick&card=home-place&seed=1&assists=guided&range=big&area=quail-fields&gun=over-under&quality=lite&controls=touch#field',
    )!;
    expect(canonical.href).toBe(`https://example.test/index3d.html?${query}&quality=lite&controls=touch#field`);
    expect(parseSignatureHuntId(canonical.search)).toBe('home-place');
    // "Hunt again" removes the seed; boot's canonicaliser restores the card's pinned one.
    const replay = nextHuntUrl(canonical.href);
    expect(canonicalSignatureHuntUrl(replay.href)!.searchParams.get('seed')).toBe('3520');
    expect(canonicalSignatureHuntUrl('https://example.test/index3d.html?play=career&card=home-place')).toBeNull();
    expect(canonicalSignatureHuntUrl('not a url')).toBeNull();
    const savedPrefs = {
      getItem: (key: string) => key === HUNT_ASSISTS_KEY
        ? JSON.stringify({ tracking: 'guided', surveyMap: false, aimRing: true, hints: true, dogRange: 'big' }) : null,
      setItem: () => { throw new Error('resolving card kit wrote preferences'); },
    };
    expect(resolveHuntAssists(`?${query}`, savedPrefs)).toEqual({
      tracking: 'beeper', surveyMap: true, aimRing: false, hints: false, dogRange: 'medium',
    });
  });

  it('returns public copy without hidden anchors and validates stale definitions', () => {
    const summary = signatureHuntSummary('home-place')!;
    expect(summary).toMatchObject({
      title: 'The Home Place', areaName: 'Cattail Coverts', dropName: 'West Track', month: 'November',
      timeOfDay: 'morning', condition: 'frost', windStrength: 'breezy', breedName: 'German Shorthaired Pointer',
      level: 4, gunName: 'Remington 870 pump', kit: 'seasoned', dogRange: 'medium', limit: 3,
    });
    expect(summary.objective).toContain('3 roosters');
    expect(summary).not.toHaveProperty('anchors');
    expect(JSON.stringify(summary)).not.toMatch(/anchors|seed|birdCount/);
    expect(signatureHuntSummary('gone')).toBeNull();

    const card = getSignatureHunt('home-place')!;
    expect(validateSignatureHunt(card)).toBe(true);
    const bad: [string, SignatureHunt][] = [
      ['unknown id', { ...card, id: 'gone' as SignatureHuntId }],
      ['hidden ground', { ...card, areaId: 'grouse-woods' }],
      ['missing drop', { ...card, dropPointId: 'missing' }],
      ['unoffered species', { ...card, areaId: 'quail-fields' }],
      ['unmodeled breed', { ...card, breedId: 'irish-setter' }],
      ['bad level', { ...card, level: 11 }],
      ['missing gun', { ...card, gunId: 'blunderbuss' }],
      ['loaded challenge', { ...card, challenge: 'loaded' }],
      ['bad condition', { ...card, condition: 'hail' as Condition }],
      ['bad hour', { ...card, timeOfDay: 'midnight' as HuntTime }],
      ['bad wind strength', { ...card, windStrength: 'gale' as WindStrength }],
      ['bad wind kit match', { ...card, gearTier: 2 }],
      ['unknown kit', { ...card, kit: 'custom' as AssistPreset }],
      ['bad dog range', { ...card, dogRange: 'huge' as DogRange }],
      ['bad seed', { ...card, seed: 0x100000000 }],
      ['empty stock', { ...card, birdCount: 0 }],
      ['no anchors', { ...card, anchors: [] }],
      ['anchor outside cover', { ...card, anchors: [{ x: 500, y: 100 }] }],
      ['anchor in truck safety zone', { ...card, anchors: [{ x: 38.5, y: 372.1 }] }],
    ];
    for (const [name, definition] of bad) expect(validateSignatureHunt(definition), name).toBe(false);
  });

  it('keeps all anchors in existing cover and outside drop safety', () => {
    const card = getSignatureHunt('home-place')!;
    const area = resolveThreeHuntArea(CARD, null);
    for (const anchor of card.anchors) {
      expect(area.patches.some((patch) => anchor.x >= patch.x && anchor.x <= patch.x + patch.w && anchor.y >= patch.y && anchor.y <= patch.y + patch.h)).toBe(true);
      for (const drop of area.dropPoints) expect(Math.hypot(anchor.x - drop.position.x, anchor.y - drop.position.y)).toBeGreaterThan(drop.safetyRadius);
    }
  });
});

describe('signature hunt setup and isolation', () => {
  beforeEach(() => resetBirdIdsForTest());

  it('pins the authored morning through the normal setup seam without reading or writing saves', () => {
    const forbidden: StorageLike = {
      getItem: () => { throw new Error('card setup read storage'); },
      setItem: () => { throw new Error('card setup wrote storage'); },
    };
    const setup = cardSetup(`${CARD}&seed=7&area=quail-fields&drop=south-gate&breed=english-setter&level=9&gun=over-under&weather=hot&wind=strong&challenge=loaded`, forbidden);
    expect(setup.area.id).toBe('pheasant-coverts');
    expect(setup.hunt.dropPointId).toBe('west-track');
    expect(setup).toMatchObject({ seed: 3520, month: 'November', challenge: 'balanced', breedId: 'gsp', level: 4, gearTier: 1, brace: null });
    expect(setup.breed.id).toBe('gsp');
    expect(setup.hunt).toMatchObject({ areaId: 'pheasant-coverts', dropPointId: 'west-track', gunId: 'remington-870', condition: 'frost', windStrength: 'breezy', timeOfDay: 'morning', huntingMethod: 'shotgun' });
    expect(setup.hunt.quick).toEqual(signatureHuntQuickConfig(getSignatureHunt('home-place')!));
    expect(setup.hunt.quick).toMatchObject({ breedId: 'gsp', level: 4, areaId: 'pheasant-coverts', gunId: 'remington-870', gearTier: 1, wind: 'breezy', weather: 'frost', breed2Id: 'none', huntingMethod: 'shotgun' });
    expect(setup.hunt.birds).toHaveLength(20);
    expect(setup.hunt.birds.every((bird) => bird.speciesId === 'ringneck')).toBe(true);

    expect(resolveThreeHuntArea(CARD, forbidden).id).toBe('pheasant-coverts');
    expect(resolveThreeHuntProfile(CARD, forbidden)).toMatchObject({ breedId: 'gsp', level: 4, gearTier: 1, brace: null });
    expect(resolveThreeHuntChallenge(CARD, forbidden)).toBe('balanced');
    expect(parseDropPointId(`${CARD}&drop=south-gate`)).toBe('west-track');
  });

  it('replays identically with its pinned seed and ignores caller randomness', () => {
    const a = cardSetup(CARD, null, () => { throw new Error('unused a'); });
    const b = cardSetup(`${CARD}&seed=999`, null, () => { throw new Error('unused b'); });
    expect(a.hunt.birds).toEqual(b.hunt.birds);
    expect(a.hunt.wind).toBe(b.hunt.wind);
    expect(a.hunt.windStrength).toBe(b.hunt.windStrength);
    expect(a.hunt.condition).toBe(b.hunt.condition);
    const c = cardSetup(`${CARD}&seed=999`, null, () => { throw new Error('unused c'); });
    resetBirdIdsForTest();
    expect(buildSignatureHuntHunt(getSignatureHunt('home-place')!)).toEqual(c.hunt);
  });

  it('leaves saved Quick, Career and Training launches untouched and falls back safely', () => {
    const initial: Record<string, string> = {};
    const store = memoryStorage(initial);
    saveQuickConfig(QUICK, store.storage);
    const added = addDogToKennel(emptyCareer(), 'Juniper', 'english-setter');
    added.career.kennel[0].level = 7;
    saveCareer(added.career, store.storage);
    const before = { ...store.data }, writes = store.writes.length;

    cardSetup(CARD, store.storage);
    expect(store.data).toEqual(before);
    expect(store.writes).toHaveLength(writes);

    const normalQuick = createThreeHuntSetup('?play=quick', mulberry32(3), store.storage);
    expect(normalQuick).toMatchObject({ breedId: 'english-setter', level: 7, gearTier: 2 });
    expect(normalQuick.area.id).toBe('quail-fields');
    expect(normalQuick.hunt.gunId).toBe('over-under');
    expect(normalQuick.hunt.birds.every((bird) => bird.speciesId === 'bobwhite')).toBe(true);

    const staleCard = createThreeHuntSetup('?play=quick&card=retired-home-place', mulberry32(3), store.storage);
    expect(staleCard).toMatchObject({ breedId: 'english-setter', level: 7 });
    expect(staleCard.area.id).toBe('quail-fields');
    expect(staleCard.launch).toEqual({ kind: 'quick' });

    const training = createThreeHuntSetup('?play=quick&training=marked-retrieve&card=home-place', mulberry32(3), store.storage);
    expect(parseSignatureHuntId('?play=quick&training=marked-retrieve&card=home-place')).toBeNull();
    expect(training.launch).toEqual({ kind: 'quick' });
    expect(training.area.id).toBe('quail-fields');
    expect(training.hunt.birds.every((bird) => bird.speciesId === 'training-pigeon')).toBe(true);

    const career = createThreeHuntSetup('?play=career&area=pheasant-coverts&card=home-place', mulberry32(3), store.storage);
    expect(parseHuntLaunch('?play=career&area=pheasant-coverts&card=home-place')).toEqual({ kind: 'career', areaId: 'pheasant-coverts' });
    expect(career).toMatchObject({ breedId: 'english-setter', level: 7 });
    expect(career.kennelDog?.name).toBe('Juniper');
    expect(career.hunt.quick).toBeUndefined();
    expect(career.hunt.birds.length).toBeGreaterThan(20);

    const standalone = createThreeHuntSetup('?area=pheasant-coverts&card=home-place', mulberry32(3), store.storage);
    expect(parseSignatureHuntId('?area=pheasant-coverts&card=home-place')).toBeNull();
    expect(standalone.launch).toBeNull();
    expect(standalone).toMatchObject({ breedId: 'english-setter', level: 8 });
    expect(standalone.hunt.quick).toBeUndefined();
    expect(store.data).toEqual(before);
  });

  it('uses unaltered spawns: anchors cover every covey, all birds start in cover and stock is not inflated', () => {
    const setup = cardSetup();
    const card = getSignatureHunt('home-place')!;
    const ordinary = createThreeHuntSetup('?area=pheasant-coverts&drop=west-track&seed=9', mulberry32(1), null);
    expect(setup.hunt.birds.length).toBe(20);
    expect(setup.hunt.birds.length).toBeLessThanOrEqual(ordinary.hunt.birds.length);
    expect(ordinary.hunt.birds.some((bird) => bird.speciesId === 'hun')).toBe(true);
    expect(new Set(setup.hunt.birds.map((bird) => bird.coveyId)).size).toBe(13);
    expect(setup.hunt.birds.filter((bird) => bird.sex === 'rooster')).toHaveLength(11);
    expect(setup.hunt.birds.filter((bird) => bird.sex === 'hen')).toHaveLength(9);
    for (const bird of setup.hunt.birds) {
      expect(bird.coveyId, 'every covey has an authored anchor').toBeLessThan(card.anchors.length);
      expect(setup.area.patches.some((patch) => bird.pos.x >= patch.x && bird.pos.x <= patch.x + patch.w && bird.pos.y >= patch.y && bird.pos.y <= patch.y + patch.h)).toBe(true);
      for (const drop of setup.area.dropPoints) expect(Math.hypot(bird.pos.x - drop.position.x, bird.pos.y - drop.position.y)).toBeGreaterThanOrEqual(drop.safetyRadius);
    }
  });

  it('offers three natural rooster chances from the public West Track walk without hidden-bird steering', () => {
    const probe = roosterProbe();
    expect(probe.firstPointAt).not.toBeNull();
    expect(probe.firstPointAt!).toBeLessThanOrEqual(45);
    expect(probe.roosterFlushes).toHaveLength(3);
    expect(probe.roosterFlushes[0]).toBeLessThanOrEqual(60);
    expect(probe.roosterFlushes[2]).toBeLessThanOrEqual(150);
  }, 15_000);
});

function roosterProbe(): { firstPointAt: number | null; roosterFlushes: number[] } {
  const setup = cardSetup();
  const area = setup.area, hunt = setup.hunt, drop = area.dropPoints.find((candidate) => candidate.id === hunt.dropPointId)!;
  const dog = new Dog({ ...hunt.dogsPos[0] }, { breed: getBreed('gsp'), level: 4, ageMult: 1 }, mulberry32(0xd0663d), area.world);
  const sim = new HuntSimulation({ hunt, dogs: [dog], area, continuousEncounter: true, rng: mulberry32(0xf1a5), challenge: setup.challenge });
  const forward = { x: Math.cos(drop.heading), y: Math.sin(drop.heading) }, left = { x: -Math.cos(drop.heading), y: Math.sin(drop.heading) };
  // The live 3D field releases the dog a few metres ahead of the arriving hunter.
  dog.pos = { x: drop.position.x + (forward.x * 5 + left.x * 2) / PROPERTY_PX_TO_M, y: drop.position.y + (forward.y * 5 + left.y * 2) / PROPERTY_PX_TO_M };
  dog.state = 'heel'; dog.gait = 'still';
  const route = area.trails.find((trail) => trail.id === 'west-pothole-line')!.points;
  const hunter: Vec2 = { ...drop.position };
  let leg = 1, heading = { ...forward }, time = 0, released = false;
  let firstPointAt: number | null = null;
  const roosterFlushes: number[] = [];
  const dt = 1000 / 30, step = (2.2 / PROPERTY_PX_TO_M) * (dt / 1000);
  const state = (): string => dog.state, gait = (): string => dog.gait;
  for (let tick = 0; tick < 150 * 30 && roosterFlushes.length < 3; tick++) {
    time += dt / 1000;
    let target: Vec2 | null = null;
    if (state() === 'pointing') target = { x: dog.pos.x + Math.cos(dog.heading) * 12, y: dog.pos.y + Math.sin(dog.heading) * 12 };
    else if (state() === 'tracking') target = { x: dog.pos.x + Math.cos(dog.heading) * 8, y: dog.pos.y + Math.sin(dog.heading) * 8 };
    if (target) {
      const dx = target.x - hunter.x, dy = target.y - hunter.y, distance = Math.hypot(dx, dy);
      if (distance > 0.2) {
        heading = { x: dx / distance, y: dy / distance };
        const moved = Math.min(step, distance);
        hunter.x += heading.x * moved; hunter.y += heading.y * moved;
      }
    } else if (leg < route.length) {
      const next = route[leg], dx = next.x - hunter.x, dy = next.y - hunter.y, distance = Math.hypot(dx, dy);
      if (distance <= step) { hunter.x = next.x; hunter.y = next.y; leg++; }
      else { heading = { x: dx / distance, y: dy / distance }; hunter.x += heading.x * step; hunter.y += heading.y * step; }
    }
    if (!released) { released = true; dog.castOff(); }
    const workAnchor = { x: hunter.x + heading.x * 26 / PROPERTY_PX_TO_M, y: hunter.y + heading.y * 26 / PROPERTY_PX_TO_M };
    const movementScale = state() === 'heel' ? 0.07 : state() === 'retrieving' ? 0.05
      : state() === 'tracking' ? (gait() === 'track' ? 0.05 : 0.025) : (gait() === 'run' ? 0.05 : 0.025);
    const events = sim.update(dt, {
      hunterPos: { ...hunter }, hunterRunning: false,
      dogMotion: [{ effortScale: 0.05, movementScale, rangeRadius: 34 / PROPERTY_PX_TO_M, workAnchor }],
    });
    for (const event of events) {
      if (event.type === 'dog-pointed' && firstPointAt === null) firstPointAt = time;
      if (event.type !== 'covey-flushed') continue;
      const flushed = hunt.birds.filter((bird) => event.birdIds.includes(bird.id));
      if (flushed.some((bird) => bird.sex === 'rooster')) roosterFlushes.push(time);
      for (const id of event.birdIds) sim.resolveBird(id, 'escaped'); // passing hunter: no shot
      sim.finishRise({ relight: false });
    }
  }
  return { firstPointAt, roosterFlushes };
}

describe('signature hunt verdicts', () => {
  beforeEach(() => resetBirdIdsForTest());

  it('keeps a fresh hunt in progress and only settles a clean limit from actual retrieval', () => {
    const fresh = cardSetup().hunt;
    expect(scoreSignatureHunt('home-place', fresh)).toMatchObject({
      verdict: 'in-progress', settled: false, clean: false, limit: 3, retrievedRoosters: 0, blemishes: [],
    });

    const hunt = cardSetup().hunt;
    retrieveRoosters(hunt, 3);
    // Three in hand while cover is still unworked is not yet a settled result.
    expect(scoreSignatureHunt('home-place', hunt)).toMatchObject({ verdict: 'in-progress', settled: false, clean: false, retrievedRoosters: 3, baggedRoosters: 3 });
    expect(endFieldSession(hunt)).toBe(true); // carrying three to hand and walking out cleanly
    const score = scoreSignatureHunt('home-place', hunt)!;
    expect(score).toMatchObject({ verdict: 'clean-limit', settled: true, clean: true, limit: 3, retrievedRoosters: 3, baggedRoosters: 3, blemishes: [] });
    expect(scoreSignatureHunt('home-place', hunt)).toEqual(score);
  });

  it('does not penalise passed or missed birds: escaped roosters and hens leave a clean limit clean', () => {
    const hunt = cardSetup().hunt;
    const allRoosters = hunt.birds.filter((bird) => bird.sex === 'rooster');
    for (const bird of allRoosters.slice(0, 3)) bird.state = 'retrieved';
    for (const bird of allRoosters.slice(3)) bird.state = 'escaped';
    for (const bird of hunt.birds.filter((bird) => bird.sex === 'hen')) bird.state = 'escaped';
    hunt.escaped = hunt.birds.filter((bird) => bird.state === 'escaped').length;
    expect(endFieldSession(hunt)).toBe(true);
    expect(scoreSignatureHunt('home-place', hunt)).toMatchObject({ verdict: 'clean-limit', clean: true, blemishes: [] });
  });

  it('scores a short bag from fewer than the limit brought to hand, including a lost downed bird', () => {
    const short = cardSetup().hunt;
    retrieveRoosters(short, 2);
    expect(endFieldSession(short)).toBe(true);
    expect(scoreSignatureHunt('home-place', short)).toMatchObject({ verdict: 'short-bag', clean: false, retrievedRoosters: 2, blemishes: [], overLimit: 0, lostBirds: 0 });

    const lost = cardSetup().hunt;
    retrieveRoosters(lost, 2);
    lost.birds.find((bird) => bird.sex === 'rooster' && bird.state === 'hidden')!.state = 'downed';
    expect(endFieldSession(lost, { abandonDowned: true })).toBe(true);
    expect(scoreSignatureHunt('home-place', lost)).toMatchObject({ verdict: 'short-bag', clean: false, retrievedRoosters: 2, baggedRoosters: 3, lostBirds: 1, blemishes: ['lost-bird'] });
  });

  it.each([
    ['protected hen', (hunt: HuntState) => {
      hunt.birds.find((bird) => bird.sex === 'hen' && bird.state === 'hidden')!.state = 'retrieved';
      retrieveRoosters(hunt, 3);
    }, ['protected-hen'], { hensDowned: 1 }],
    ['over the limit', (hunt: HuntState) => retrieveRoosters(hunt, 4), ['over-limit'], { overLimit: 1, retrievedRoosters: 4 }],
    ['lost downed rooster', (hunt: HuntState) => {
      retrieveRoosters(hunt, 3);
      hunt.birds.find((bird) => bird.sex === 'rooster' && bird.state === 'hidden')!.state = 'downed';
    }, ['over-limit', 'lost-bird'], { overLimit: 1, lostBirds: 1 }],
    ['low shot', (hunt: HuntState) => { retrieveRoosters(hunt, 3); hunt.safety = { lowShots: 1, dogInLine: 0 }; }, ['unsafe-shot'], { unsafeShots: 1, lowShots: 1 }],
    ['dog in line', (hunt: HuntState) => { retrieveRoosters(hunt, 3); hunt.safety = { lowShots: 0, dogInLine: 1 }; }, ['unsafe-shot'], { unsafeShots: 1, dogInLine: 1 }],
  ] as const)('marks a limit brought to hand with %s as blemished, never clean', (_name, stage, blemishes, extra) => {
    const hunt = cardSetup().hunt;
    stage(hunt);
    expect(endFieldSession(hunt, { abandonDowned: true })).toBe(true);
    const score = scoreSignatureHunt('home-place', hunt)!;
    expect(score).toMatchObject({ verdict: 'blemished-limit', clean: false, settled: true, blemishes, ...extra });
    expect(score.clean).toBe(false);
  });

  it('never trusts stale counters to hide a hen, extra rooster or loss recorded by the birds', () => {
    const hen = cardSetup().hunt;
    hen.henDowns = 0;
    hen.birds.find((bird) => bird.sex === 'hen' && bird.state === 'hidden')!.state = 'retrieved';
    retrieveRoosters(hen, 3);
    expect(endFieldSession(hen)).toBe(true);
    expect(scoreSignatureHunt('home-place', hen)).toMatchObject({ blemishes: ['protected-hen'], clean: false });

    const extra = cardSetup().hunt;
    extra.overLimit = 0;
    retrieveRoosters(extra, 4);
    expect(endFieldSession(extra)).toBe(true);
    expect(scoreSignatureHunt('home-place', extra)).toMatchObject({ overLimit: 1, blemishes: ['over-limit'], clean: false });

    const lost = cardSetup().hunt;
    lost.lostBirds = 0;
    const rooster = lost.birds.find((bird) => bird.sex === 'rooster' && bird.state === 'hidden')!;
    retrieveRoosters(lost, 3);
    rooster.state = 'downed'; rooster.lost = true; // dog gave up the mark; session not yet ended
    expect(scoreSignatureHunt('home-place', lost)?.lostBirds).toBe(1);
    expect(scoreSignatureHunt('home-place', lost)?.clean).toBe(false);

    const counterHen = cleanHunt(); counterHen.henDowns = 1;
    expect(scoreSignatureHunt('home-place', counterHen)).toMatchObject({ verdict: 'blemished-limit', clean: false, blemishes: ['protected-hen'] });
    const counterLost = cleanHunt(); counterLost.lostBirds = 1;
    expect(scoreSignatureHunt('home-place', counterLost)).toMatchObject({ verdict: 'blemished-limit', clean: false, blemishes: ['lost-bird'] });
  });

  it('rejects unknown cards, ordinary hunts and tampered card conduct', () => {
    const clean = cleanHunt();
    expect(scoreSignatureHunt('gone', clean)).toBeNull();
    expect(scoreSignatureHunt(null, clean)).toBeNull();
    expect(scoreSignatureHunt('home-place', null as unknown as HuntState)).toBeNull();
    const ordinary = createThreeHuntSetup('?area=pheasant-coverts&drop=west-track&seed=3520', mulberry32(1), null).hunt;
    expect(scoreSignatureHunt('home-place', ordinary)).toBeNull();

    const tamper: [string, (hunt: HuntState) => void][] = [
      ['area', (hunt) => { hunt.areaId = 'quail-fields'; }],
      ['drop', (hunt) => { hunt.dropPointId = 'south-gate'; }],
      ['gun', (hunt) => { hunt.gunId = 'over-under'; }],
      ['condition', (hunt) => { hunt.condition = 'mild'; }],
      ['wind strength', (hunt) => { hunt.windStrength = 'strong'; }],
      ['hour', (hunt) => { hunt.timeOfDay = 'dawn'; }],
      ['wind direction', (hunt) => { hunt.wind += 0.1; }],
      ['preserve day', (hunt) => { hunt.preserve = true; }],
      ['missing method', (hunt) => { hunt.huntingMethod = undefined; }],
      ['goshawk', (hunt) => { hunt.huntingMethod = 'goshawk'; }],
      ['missing quick', (hunt) => { hunt.quick = undefined; }],
      ['wrong quick level', (hunt) => { hunt.quick!.level = 9; }],
      ['wrong quick gun', (hunt) => { hunt.quick!.gunId = 'over-under'; }],
      ['wrong quick gear', (hunt) => { hunt.quick!.gearTier = 3; }],
      ['wrong quick weather', (hunt) => { hunt.quick!.weather = 'mild'; }],
      ['wrong quick wind', (hunt) => { hunt.quick!.wind = 'calm'; }],
      ['brace in quick', (hunt) => { hunt.quick!.breed2Id = 'english-setter'; }],
      ['wrong quick method', (hunt) => { hunt.quick!.huntingMethod = 'goshawk'; }],
      ['shorter stock', (hunt) => { hunt.birds.pop(); }],
      ['other species', (hunt) => { hunt.birds[0].speciesId = 'hun'; }],
    ];
    for (const [name, change] of tamper) {
      const hunt = structuredClone(clean);
      change(hunt);
      expect(scoreSignatureHunt('home-place', hunt), name).toBeNull();
    }
    for (const [name, bad] of [
      ['negative hens', { ...structuredClone(clean), henDowns: -1 }],
      ['fractional limit', { ...structuredClone(clean), overLimit: 0.5 }],
      ['NaN loss', { ...structuredClone(clean), lostBirds: Number.NaN }],
      ['infinite safety', { ...structuredClone(clean), safety: { lowShots: Infinity, dogInLine: 0 } }],
      ['negative safety', { ...structuredClone(clean), safety: { lowShots: 0, dogInLine: -1 } }],
      ['missing birds', { ...structuredClone(clean), birds: null }],
    ] as [string, HuntState][]) expect(scoreSignatureHunt('home-place', bad), name).toBeNull();
  });

  it('exposes plain labels for the next UI layer', () => {
    expect(SIGNATURE_HUNT_VERDICT_LABELS).toMatchObject({ 'clean-limit': 'Clean limit', 'blemished-limit': 'Blemished limit', 'short-bag': 'Short bag', 'in-progress': 'In progress' });
    expect(SIGNATURE_HUNT_BLEMISH_LABELS['protected-hen']).toBe('Protected hen downed');
    expect(Object.keys(SIGNATURE_HUNT_BLEMISH_LABELS)).toEqual(['protected-hen', 'over-limit', 'lost-bird', 'unsafe-shot']);
  });
});
