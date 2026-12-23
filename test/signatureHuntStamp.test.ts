import { beforeEach, describe, expect, it } from 'vitest';
import { resetBirdIdsForTest } from '../src/game/birds';
import type { StorageLike } from '../src/game/career';
import { createThreeHuntSetup } from '../src/game/gameplayMode';
import { endFieldSession, type HuntState } from '../src/game/state';
import {
  SIGNATURE_HUNT_STAMP_KEY,
  awardCleanSignatureHunt,
  emptySignatureHuntStamps,
  formatSignatureHuntStampTime,
  readSignatureHuntStamps,
  retrySignatureHuntStamp,
  sanitizeSignatureHuntStamps,
  saveSignatureHuntStamps,
  settleSignatureHuntCard,
  signatureHuntStamp,
} from '../src/game/signatureHuntStamp';

function memoryStorage(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  const writes: { key: string; value: string }[] = [];
  const storage: StorageLike = {
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => { writes.push({ key, value }); data[key] = value; },
    removeItem: (key) => { delete data[key]; },
    get length() { return Object.keys(data).length; },
    key: (index) => Object.keys(data)[index] ?? null,
  };
  return { data, writes, storage };
}

function cleanCardHunt(): HuntState {
  resetBirdIdsForTest();
  const hunt = createThreeHuntSetup('?play=quick&card=home-place', () => { throw new Error('card used caller rng'); }, null).hunt;
  const roosters = hunt.birds.filter((bird) => bird.sex === 'rooster' && bird.state === 'hidden').slice(0, 3);
  for (const bird of roosters) bird.state = 'retrieved';
  expect(endFieldSession(hunt)).toBe(true);
  return hunt;
}

function cleanHuntWithHen(): HuntState {
  resetBirdIdsForTest();
  const hunt = createThreeHuntSetup('?play=quick&card=home-place', () => { throw new Error('card used caller rng'); }, null).hunt;
  hunt.birds.find((bird) => bird.sex === 'hen' && bird.state === 'hidden')!.state = 'retrieved';
  const roosters = hunt.birds.filter((bird) => bird.sex === 'rooster' && bird.state === 'hidden').slice(0, 3);
  for (const bird of roosters) bird.state = 'retrieved';
  expect(endFieldSession(hunt)).toBe(true);
  return hunt;
}

describe('signature hunt clean stamps', () => {
  beforeEach(() => resetBirdIdsForTest());

  it('sanitizes records and reads damaged or unavailable storage safely', () => {
    expect(sanitizeSignatureHuntStamps(null)).toEqual(emptySignatureHuntStamps());
    expect(sanitizeSignatureHuntStamps({ version: 2, cards: { 'home-place': { cleanLimits: 2, bestSeconds: 10 } } })).toEqual(emptySignatureHuntStamps());
    expect(sanitizeSignatureHuntStamps({
      version: 1,
      cards: {
        'home-place': { cleanLimits: 2, bestSeconds: 211.6 },
        'unknown-card': { cleanLimits: 5, bestSeconds: 1 },
        'retired': { cleanLimits: -1, bestSeconds: 10 },
      },
    })).toEqual({ version: 1, cards: { 'home-place': { cleanLimits: 2, bestSeconds: 212 } } });
    const bad = {
      getItem: () => { throw new Error('storage denied'); },
      setItem: () => { throw new Error('storage denied'); },
    };
    expect(readSignatureHuntStamps(bad)).toEqual(emptySignatureHuntStamps());
    expect(signatureHuntStamp({ version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 99 } } }, 'home-place'))
      .toEqual({ cardId: 'home-place', cleanLimits: 1, bestSeconds: 99 });
    expect(signatureHuntStamp(emptySignatureHuntStamps(), 'home-place')).toBeNull();
    expect(signatureHuntStamp({ version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 99 } } }, 'gone')).toBeNull();
  });

  it('keeps the best clean time while counting further clean limits', () => {
    const first = awardCleanSignatureHunt(emptySignatureHuntStamps(), 'home-place', 212.6);
    expect(first).toMatchObject({ first: true, improved: true, stamp: { cardId: 'home-place', cleanLimits: 1, bestSeconds: 213 } });
    const slower = awardCleanSignatureHunt(first.record, 'home-place', 300);
    expect(slower).toMatchObject({ first: false, improved: false, stamp: { cleanLimits: 2, bestSeconds: 213 } });
    const faster = awardCleanSignatureHunt(slower.record, 'home-place', 179.4);
    expect(faster).toMatchObject({ first: false, improved: true, stamp: { cleanLimits: 3, bestSeconds: 179 } });
    expect(formatSignatureHuntStampTime(179)).toBe('2:59');
    expect(formatSignatureHuntStampTime(0)).toBe('0:00');
    expect(formatSignatureHuntStampTime(Number.NaN)).toBe('0:00');
  });

  it('verifies writes and rolls back a failed or mismatched write', () => {
    const memory = memoryStorage();
    expect(saveSignatureHuntStamps(memory.storage, awardCleanSignatureHunt(emptySignatureHuntStamps(), 'home-place', 120).record)).toEqual({ ok: true });
    const previous = memory.data[SIGNATURE_HUNT_STAMP_KEY];
    expect(readSignatureHuntStamps(memory.storage).cards['home-place']).toEqual({ cleanLimits: 1, bestSeconds: 120 });

    // A write that throws after changing storage restores the previous record.
    const record = awardCleanSignatureHunt(readSignatureHuntStamps(memory.storage), 'home-place', 90).record;
    let failed = false;
    const failing: StorageLike = {
      getItem: (key) => memory.data[key] ?? null,
      setItem: (key, value) => {
        if (!failed) { failed = true; memory.data[key] = 'partial'; throw new Error('quota'); }
        memory.data[key] = value;
      },
    };
    expect(saveSignatureHuntStamps(failing, record)).toMatchObject({ ok: false, reason: 'write-failed' });
    expect(memory.data[SIGNATURE_HUNT_STAMP_KEY]).toBe(previous);

    // A write that appears to succeed but reads back differently also rolls back.
    const mismatched: StorageLike = {
      getItem: (key) => memory.data[key] ?? null,
      setItem: (key, value) => { memory.data[key] = value === previous ? value : 'stale'; },
    };
    expect(saveSignatureHuntStamps(mismatched, record)).toMatchObject({ ok: false, reason: 'verify-failed' });
    expect(memory.data[SIGNATURE_HUNT_STAMP_KEY]).toBe(previous);

    expect(saveSignatureHuntStamps(null, record)).toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('awards one verified stamp per settled clean hunt even when repeatedly rendered', () => {
    const memory = memoryStorage();
    const hunt = cleanCardHunt();
    const first = settleSignatureHuntCard('home-place', hunt, 212.6, memory.storage)!;
    expect(first).toMatchObject({
      cardId: 'home-place', persisted: true, savedNow: true, repeated: false, storageNote: null,
      stamp: { cleanLimits: 1, bestSeconds: 213 }, score: { verdict: 'clean-limit', clean: true },
    });
    expect(memory.writes).toHaveLength(1);
    const saved = JSON.parse(memory.data[SIGNATURE_HUNT_STAMP_KEY]);
    expect(saved.cards['home-place']).toEqual({ cleanLimits: 1, bestSeconds: 213 });

    // The same completed HuntState cannot be awarded twice by a repaint or a
    // second summary render.
    const second = settleSignatureHuntCard('home-place', hunt, 212.6, memory.storage)!;
    expect(second).toMatchObject({ persisted: true, savedNow: false, repeated: true, stamp: { cleanLimits: 1, bestSeconds: 213 } });
    expect(memory.writes).toHaveLength(1);

    // A fresh replay is a new HuntState and may improve the same local profile.
    const replay = settleSignatureHuntCard('home-place', cleanCardHunt(), 180.2, memory.storage)!;
    expect(replay).toMatchObject({ persisted: true, savedNow: true, repeated: false, stamp: { cleanLimits: 2, bestSeconds: 180 } });
    expect(memory.writes).toHaveLength(2);
    expect(readSignatureHuntStamps(memory.storage).cards['home-place']).toEqual({ cleanLimits: 2, bestSeconds: 180 });
  });

  it('never changes a stamp for a blemished limit and still reports the existing best', () => {
    const memory = memoryStorage();
    settleSignatureHuntCard('home-place', cleanCardHunt(), 205, memory.storage);
    const writes = memory.writes.length;
    const blemished = cleanHuntWithHen();
    const result = settleSignatureHuntCard('home-place', blemished, 100, memory.storage)!;
    expect(result.score).toMatchObject({ verdict: 'blemished-limit', clean: false, blemishes: ['protected-hen'] });
    expect(result).toMatchObject({ persisted: true, savedNow: false, repeated: false, stamp: { cleanLimits: 1, bestSeconds: 205 }, storageNote: null });
    expect(memory.writes).toHaveLength(writes);
    expect(retrySignatureHuntStamp(blemished, memory.storage)).toBeNull();
  });

  it('keeps a clean stamp visible when storage denies the write, then recovers it on retry without counting twice', () => {
    const memory = memoryStorage();
    let denied = true;
    let writes = 0;
    const storage: StorageLike = {
      getItem: (key) => { if (denied) throw new Error('denied'); return memory.data[key] ?? null; },
      setItem: (key, value) => { if (denied) throw new Error('denied'); writes++; memory.data[key] = value; },
      removeItem: (key) => { if (denied) throw new Error('denied'); delete memory.data[key]; },
    };
    const hunt = cleanCardHunt();
    const first = settleSignatureHuntCard('home-place', hunt, 222, storage)!;
    expect(first).toMatchObject({
      persisted: false, savedNow: false, repeated: false,
      stamp: { cleanLimits: 1, bestSeconds: 222 }, score: { verdict: 'clean-limit', clean: true },
    });
    expect(first.storageNote).toContain('kept for this visit only');
    expect(writes).toBe(0);

    // Repeated rendering while storage is still denied does not attempt again.
    const repeated = settleSignatureHuntCard('home-place', hunt, 222, storage)!;
    expect(repeated).toMatchObject({ persisted: false, savedNow: false, repeated: true, stamp: { cleanLimits: 1, bestSeconds: 222 } });
    expect(writes).toBe(0);

    denied = false;
    const saved = retrySignatureHuntStamp(hunt, storage)!;
    expect(saved).toMatchObject({ persisted: true, savedNow: true, stamp: { cleanLimits: 1, bestSeconds: 222 }, storageNote: null });
    expect(writes).toBe(1);
    expect(readSignatureHuntStamps(storage).cards['home-place']).toEqual({ cleanLimits: 1, bestSeconds: 222 });

    // Retrying again is a no-op, and settlement never awards the same hunt twice.
    expect(retrySignatureHuntStamp(hunt, storage)).toMatchObject({ persisted: true, savedNow: false, repeated: true, stamp: { cleanLimits: 1, bestSeconds: 222 } });
    const again = settleSignatureHuntCard('home-place', hunt, 222, storage)!;
    expect(again).toMatchObject({ persisted: true, savedNow: false, repeated: true, stamp: { cleanLimits: 1, bestSeconds: 222 } });
    expect(writes).toBe(1);
  });

  it('keeps the better stored record when a retry becomes readable only later', () => {
    const memory = memoryStorage({
      [SIGNATURE_HUNT_STAMP_KEY]: JSON.stringify({ version: 1, cards: { 'home-place': { cleanLimits: 2, bestSeconds: 150 } } }),
    });
    let blocked = true;
    const storage: StorageLike = {
      getItem: (key) => { if (blocked) throw new Error('denied'); return memory.data[key] ?? null; },
      setItem: (key, value) => { if (blocked) throw new Error('denied'); memory.writes.push({ key, value }); memory.data[key] = value; },
      removeItem: (key) => { if (blocked) throw new Error('denied'); delete memory.data[key]; },
    };
    const hunt = cleanCardHunt();
    const first = settleSignatureHuntCard('home-place', hunt, 222, storage)!;
    expect(first).toMatchObject({ persisted: false, stamp: { cleanLimits: 1, bestSeconds: 222 } });
    expect(first.storageNote).toContain('kept for this visit only');
    blocked = false;
    const recovered = retrySignatureHuntStamp(hunt, storage)!;
    // The older two clean limits and faster time stay; retrying neither
    // overwrites them with the pending copy nor counts the run twice.
    expect(recovered).toMatchObject({ persisted: true, savedNow: false, stamp: { cleanLimits: 2, bestSeconds: 150 } });
    expect(memory.writes).toHaveLength(0);
    expect(JSON.parse(memory.data[SIGNATURE_HUNT_STAMP_KEY]).cards['home-place']).toEqual({ cleanLimits: 2, bestSeconds: 150 });
  });

  it('settles nothing for invalid card conduct and does not write for short bags', () => {
    const memory = memoryStorage();
    const ordinary = createThreeHuntSetup('?area=pheasant-coverts&drop=west-track&seed=3520', () => 0.5, null).hunt;
    expect(settleSignatureHuntCard('home-place', ordinary, 100, memory.storage)).toBeNull();
    expect(settleSignatureHuntCard('gone', cleanCardHunt(), 100, memory.storage)).toBeNull();

    resetBirdIdsForTest();
    const short = createThreeHuntSetup('?play=quick&card=home-place', () => 0.5, null).hunt;
    for (const bird of short.birds.filter((candidate) => candidate.sex === 'rooster' && candidate.state === 'hidden').slice(0, 2)) bird.state = 'retrieved';
    expect(endFieldSession(short)).toBe(true);
    const result = settleSignatureHuntCard('home-place', short, 100, memory.storage)!;
    expect(result.score).toMatchObject({ verdict: 'short-bag', clean: false });
    expect(result).toMatchObject({ stamp: null, persisted: false, savedNow: false, storageNote: null });
    expect(memory.writes).toHaveLength(0);
    expect(memory.data[SIGNATURE_HUNT_STAMP_KEY]).toBeUndefined();
  });
});
