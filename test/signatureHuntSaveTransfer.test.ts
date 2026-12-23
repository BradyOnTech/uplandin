import { describe, expect, it } from 'vitest';
import { addDogToKennel, CAREER_KEY, emptyCareer, loadCareer, setHomeRegion, type Career, type StorageLike } from '../src/game/career';
import {
  applySave,
  applySaveDetailed,
  exportSave,
  exportSaveResult,
  parseSave,
  SAVE_APP,
  SAVE_VERSION,
  type SaveFile,
  type SaveProfile,
} from '../src/game/saveFile';
import {
  SIGNATURE_HUNT_STAMP_KEY,
  readSignatureHuntStamps,
  type SignatureHuntStampRecord,
} from '../src/game/signatureHuntStamp';

const PROBE_KEY = 'uplandin.storage.probe.v1';
type FaultAction = 'throw' | 'ignore' | 'write-then-throw' | 'stale' | null;
type Fault = (key: string, value: string, phase: 'set' | 'remove', writeNumber: number) => FaultAction;

function store(initial: Record<string, string> = {}, fault?: Fault) {
  const data: Record<string, string> = { ...initial };
  const log: { key: string; value: string; phase: 'set' | 'remove' }[] = [];
  let writes = 0;
  const storage: StorageLike & { data: Record<string, string>; log: typeof log; writeCount: () => number; removeItem(key: string): void } = {
    data, log,
    writeCount: () => writes,
    getItem: key => data[key] ?? null,
    setItem(key, value) {
      if (key === PROBE_KEY) { data[key] = value; return; }
      writes++;
      log.push({ key, value, phase: 'set' });
      const action = fault?.(key, value, 'set', writes) ?? null;
      if (action === 'throw') throw new Error('QuotaExceededError');
      if (action === 'ignore') return;
      if (action === 'stale') { data[key] = 'stale'; return; }
      data[key] = value;
      if (action === 'write-then-throw') throw new Error('QuotaExceededError');
    },
    removeItem(key) {
      if (key === PROBE_KEY) { delete data[key]; return; }
      writes++;
      log.push({ key, value: '', phase: 'remove' });
      const action = fault?.(key, '', 'remove', writes) ?? null;
      if (action === 'throw') throw new Error('QuotaExceededError');
      delete data[key];
    },
  };
  return storage;
}

function career(hunts = 4): Career {
  const built = addDogToKennel(setHomeRegion(emptyCareer(), 'southern-plains'), 'Millie', 'gsp');
  return { ...built.career, hunts };
}

function home(cleanLimits: number, bestSeconds: number): SignatureHuntStampRecord {
  return { version: 1, cards: { 'home-place': { cleanLimits, bestSeconds } } };
}

function makeSave(hunts = 4, settings: Record<string, string> = {}, profile?: SaveFile['profile']): SaveFile {
  return {
    app: SAVE_APP, version: SAVE_VERSION, exportedAt: '2026-12-20T12:00:00.000Z',
    career: career(hunts), settings, ...(profile ? { profile } : {}),
  };
}

const stampProfile = (record: SignatureHuntStampRecord): SaveProfile => ({ signatureHuntStamps: record });

describe('featured hunt stamps in manual save transfer', () => {
  it('exports canonical stamps as optional profile data and imports them onto a fresh device', () => {
    const device = store({
      [CAREER_KEY]: JSON.stringify(career(6)),
      'uplandin.3d.quality': 'high',
      [SIGNATURE_HUNT_STAMP_KEY]: JSON.stringify({
        version: 1,
        cards: {
          'home-place': { cleanLimits: 2, bestSeconds: 211.6, extra: 'ignored' },
          'unknown-card': { cleanLimits: 99, bestSeconds: 1 },
        },
      }),
    });
    const exported = exportSaveResult(device, new Date('2026-10-02T15:00:00Z'));
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.save.profile).toEqual(stampProfile(home(2, 212)));
    expect(exported.save.settings).not.toHaveProperty(SIGNATURE_HUNT_STAMP_KEY);
    const text = JSON.stringify(exported.save);
    expect(text).not.toContain('unknown-card');
    expect(text).not.toContain('"extra"');

    const parsed = parseSave(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.save.profile).toEqual(stampProfile(home(2, 212)));
    const fresh = store();
    const applied = applySaveDetailed(parsed.save, fresh);
    expect(applied).toMatchObject({ ok: true, restored: true });
    expect(applied.touched).toEqual(['uplandin.3d.quality', SIGNATURE_HUNT_STAMP_KEY, CAREER_KEY]);
    expect(fresh.data[SIGNATURE_HUNT_STAMP_KEY]).toBe(JSON.stringify(home(2, 212)));
    expect(readSignatureHuntStamps(fresh)).toEqual(home(2, 212));
    expect(fresh.data['uplandin.3d.quality']).toBe('high');
    expect(loadCareer(fresh).hunts).toBe(6);

    // Saves without stamps keep the old shape; malformed local stamps are omitted on export.
    const plain = exportSave(store({ [CAREER_KEY]: JSON.stringify(career()) }));
    expect(plain).not.toHaveProperty('profile');
    expect(parseSave(JSON.stringify(plain))).toMatchObject({ ok: true });
    for (const raw of [
      '{not json', '[]',
      JSON.stringify({ version: 2, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 60 } } }),
      JSON.stringify({ version: 1, cards: { 'home-place': { cleanLimits: 'two', bestSeconds: 60 } } }),
      JSON.stringify({ version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 60 } }, junk: 'x'.repeat(5_000) }),
    ]) {
      const save = exportSave(store({ [CAREER_KEY]: JSON.stringify(career()), [SIGNATURE_HUNT_STAMP_KEY]: raw }));
      expect(save, raw.slice(0, 30)).not.toHaveProperty('profile');
    }
  });

  it('preserves existing stamps for older or malformed files and never writes injected junk', () => {
    const existing = JSON.stringify(home(3, 150));
    const olderText = JSON.stringify({
      app: SAVE_APP, version: SAVE_VERSION, exportedAt: '2026-01-01T00:00:00.000Z',
      career: career(2), settings: { 'uplandin.3d.sound': 'off' },
    });
    const older = parseSave(olderText);
    expect(older.ok).toBe(true);
    if (!older.ok) return;
    expect(older.save).not.toHaveProperty('profile');
    const olderTarget = store({ [SIGNATURE_HUNT_STAMP_KEY]: existing, [CAREER_KEY]: JSON.stringify(career(1)) });
    expect(applySaveDetailed(older.save, olderTarget)).toMatchObject({ ok: true, restored: true });
    expect(olderTarget.data[SIGNATURE_HUNT_STAMP_KEY]).toBe(existing);
    expect(olderTarget.data['uplandin.3d.sound']).toBe('off');
    expect(loadCareer(olderTarget).hunts).toBe(2);

    const badStamps: unknown[] = [
      null, 'stamps', [], { version: 2, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 60 } } },
      { version: 1, cards: [] },
      { version: 1, cards: { 'home-place': { cleanLimits: 0, bestSeconds: 60 } } },
      { version: 1, cards: { 'home-place': { cleanLimits: 1.5, bestSeconds: 60 } } },
      { version: 1, cards: { 'home-place': { cleanLimits: '1', bestSeconds: 60 } } },
      { version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: -1 } } },
      { version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 1e300 } } },
      { version: 1, cards: { 'home-place': { cleanLimits: 1e15, bestSeconds: 60 } } },
      { version: 1, cards: { 'unknown-card': { cleanLimits: 5, bestSeconds: 10 } } },
      { version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 60 } }, junk: 'x'.repeat(5_000) },
    ];
    for (const bad of badStamps) {
      const parsed = parseSave(JSON.stringify({
        ...older.save, profile: { signatureHuntStamps: bad },
      }));
      expect(parsed.ok, String(bad).slice(0, 40)).toBe(true);
      if (parsed.ok) expect(parsed.save).not.toHaveProperty('profile');

      const injected: SaveFile = {
        ...makeSave(2, { 'uplandin.3d.sound': 'off' }),
        profile: { signatureHuntStamps: bad as SignatureHuntStampRecord },
      };
      const target = store({ [SIGNATURE_HUNT_STAMP_KEY]: existing, [CAREER_KEY]: JSON.stringify(career(1)) });
      expect(applySaveDetailed(injected, target).ok).toBe(true);
      expect(target.data[SIGNATURE_HUNT_STAMP_KEY]).toBe(existing);
      expect(target.log.some(entry => entry.key === SIGNATURE_HUNT_STAMP_KEY)).toBe(false);
    }

    // The stamp key cannot be smuggled through settings either.
    const smuggled = makeSave(2, {
      'uplandin.3d.sound': 'off',
      [SIGNATURE_HUNT_STAMP_KEY]: JSON.stringify(home(99, 1)),
    });
    const smuggledTarget = store({ [SIGNATURE_HUNT_STAMP_KEY]: existing });
    expect(applySaveDetailed(smuggled, smuggledTarget).ok).toBe(true);
    expect(smuggledTarget.data[SIGNATURE_HUNT_STAMP_KEY]).toBe(existing);
    expect(smuggledTarget.data['uplandin.3d.sound']).toBe('off');
  });

  it('merges max valid count and min valid best time without adding or duplicating on repeat', () => {
    const incoming = makeSave(4, {}, stampProfile(home(5, 180)));
    const local = store({ [SIGNATURE_HUNT_STAMP_KEY]: JSON.stringify(home(3, 150)) });
    const first = applySaveDetailed(incoming, local);
    expect(first).toMatchObject({ ok: true, restored: true });
    expect(first.touched).toEqual([SIGNATURE_HUNT_STAMP_KEY, CAREER_KEY]);
    expect(JSON.parse(local.data[SIGNATURE_HUNT_STAMP_KEY])).toEqual(home(5, 150));
    const stampWrites = local.log.filter(entry => entry.key === SIGNATURE_HUNT_STAMP_KEY).length;
    expect(stampWrites).toBe(1);

    const second = applySaveDetailed(incoming, local);
    expect(second).toMatchObject({ ok: true, restored: true });
    expect(second.touched).not.toContain(SIGNATURE_HUNT_STAMP_KEY);
    expect(local.log.filter(entry => entry.key === SIGNATURE_HUNT_STAMP_KEY)).toHaveLength(stampWrites);
    expect(JSON.parse(local.data[SIGNATURE_HUNT_STAMP_KEY])).toEqual(home(5, 150));

    const betterCount = store({ [SIGNATURE_HUNT_STAMP_KEY]: JSON.stringify(home(7, 150)) });
    expect(applySaveDetailed(makeSave(4, {}, stampProfile(home(4, 120))), betterCount).ok).toBe(true);
    expect(JSON.parse(betterCount.data[SIGNATURE_HUNT_STAMP_KEY])).toEqual(home(7, 120));

    const worse = store({ [SIGNATURE_HUNT_STAMP_KEY]: JSON.stringify(home(7, 120)) });
    const kept = applySaveDetailed(makeSave(4, {}, stampProfile(home(2, 300))), worse);
    expect(kept.ok).toBe(true);
    expect(kept.touched).not.toContain(SIGNATURE_HUNT_STAMP_KEY);
    expect(worse.data[SIGNATURE_HUNT_STAMP_KEY]).toBe(JSON.stringify(home(7, 120)));

    const sequence = store();
    for (const record of [home(3, 150), home(5, 180), home(3, 150)]) {
      expect(applySaveDetailed(makeSave(4, {}, stampProfile(record)), sequence).ok).toBe(true);
    }
    expect(JSON.parse(sequence.data[SIGNATURE_HUNT_STAMP_KEY])).toEqual(home(5, 150));

    // A local record with extra junk is cleaned to canonical stamps when an import merges.
    const messy = store({
      [SIGNATURE_HUNT_STAMP_KEY]: JSON.stringify({
        version: 1,
        cards: { 'home-place': { cleanLimits: 3, bestSeconds: 150, extra: 'old' }, unknown: { cleanLimits: 1, bestSeconds: 1 } },
      }),
    });
    expect(applySaveDetailed(makeSave(4, {}, stampProfile(home(5, 180))), messy).ok).toBe(true);
    expect(messy.data[SIGNATURE_HUNT_STAMP_KEY]).toBe(JSON.stringify(home(5, 150)));
  });

  it('parses only canonical known stamps and keeps them out of the career', () => {
    const base = {
      app: SAVE_APP, version: SAVE_VERSION, exportedAt: '2026-12-20T12:00:00.000Z',
      career: career(3), settings: { 'uplandin.3d.sound': 'off' },
    };
    const profile = (value: unknown) => {
      const read = parseSave(JSON.stringify({ ...base, profile: value }));
      expect(read.ok).toBe(true);
      return read.ok ? read.save.profile : undefined;
    };
    expect(profile(undefined)).toBeUndefined();
    expect(profile(null)).toBeUndefined();
    expect(profile('stamps')).toBeUndefined();
    expect(profile([])).toBeUndefined();
    expect(profile({ signatureHuntStamps: { version: 2, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 60 } } } })).toBeUndefined();
    expect(profile({ signatureHuntStamps: { version: 1, cards: { 'unknown': { cleanLimits: 1, bestSeconds: 60 } } } })).toBeUndefined();
    expect(profile({ signatureHuntStamps: { version: 1, cards: { 'home-place': { cleanLimits: 0, bestSeconds: 60 } } } })).toBeUndefined();
    expect(profile({ signatureHuntStamps: { version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 1e300 } } } })).toBeUndefined();
    expect(profile({ signatureHuntStamps: { version: 1, cards: { 'home-place': { cleanLimits: 1e15, bestSeconds: 60 } } } })).toBeUndefined();
    expect(profile({
      signatureHuntStamps: {
        version: 1,
        cards: { 'home-place': { cleanLimits: 2, bestSeconds: 211.6, extra: 'drop' }, 'unknown': { cleanLimits: 9, bestSeconds: 1 } },
        extra: 'drop',
      },
      extra: 'drop',
    })).toEqual(stampProfile(home(2, 212)));
    expect(profile({
      signatureHuntStamps: { version: 1, cards: { 'home-place': { cleanLimits: 1, bestSeconds: 60 } }, junk: 'x'.repeat(5_000) },
    })).toBeUndefined();

    const parsed = parseSave(JSON.stringify({ ...base, profile: stampProfile(home(2, 212)) }));
    expect(parsed.ok && parsed.save.career.hunts).toBe(3);
    if (parsed.ok) {
      expect(parsed.save.settings).toEqual({ 'uplandin.3d.sound': 'off' });
      expect(parsed.save.profile).toEqual(stampProfile(home(2, 212)));
      expect(parsed.save.career).not.toHaveProperty('profile');
      expect(parsed.save.career).not.toHaveProperty('signatureHuntStamps');
    }
  });

  it('verifies the stamp write, rolls back on denial or mismatch, and refuses unreadable profile storage', () => {
    const initial = {
      [CAREER_KEY]: JSON.stringify(career(4)),
      'uplandin.3d.quality': 'high',
      [SIGNATURE_HUNT_STAMP_KEY]: JSON.stringify(home(2, 150)),
    };
    const incoming = makeSave(9, { 'uplandin.3d.quality': 'lite', 'uplandin.3d.sound': 'off' }, stampProfile(home(5, 180)));

    let failedStamp = false;
    const denied = store(initial, (key, _value, phase) => {
      if (key === SIGNATURE_HUNT_STAMP_KEY && phase === 'set' && !failedStamp) { failedStamp = true; return 'throw'; }
      return null;
    });
    const deniedResult = applySaveDetailed(incoming, denied);
    expect(deniedResult).toMatchObject({
      ok: false, restored: true, failedKey: SIGNATURE_HUNT_STAMP_KEY, reason: 'write-failed',
      touched: ['uplandin.3d.quality', 'uplandin.3d.sound', SIGNATURE_HUNT_STAMP_KEY],
    });
    expect(denied.data).toEqual(initial);
    expect(applySave(incoming, store(initial, (key, _value, phase) => key === SIGNATURE_HUNT_STAMP_KEY && phase === 'set' ? 'throw' : null))).toBe(false);

    let staled = false;
    const mismatched = store(initial, (key, _value, phase) => {
      if (key === SIGNATURE_HUNT_STAMP_KEY && phase === 'set' && !staled) { staled = true; return 'stale'; }
      return null;
    });
    const mismatchResult = applySaveDetailed(incoming, mismatched);
    expect(mismatchResult).toMatchObject({
      ok: false, restored: true, failedKey: SIGNATURE_HUNT_STAMP_KEY, reason: 'verify-failed',
    });
    expect(mismatched.data).toEqual(initial);

    let failedCareer = false;
    const late = store(initial, (key, _value, phase) => {
      if (key === CAREER_KEY && phase === 'set' && !failedCareer) { failedCareer = true; return 'throw'; }
      return null;
    });
    const lateResult = applySaveDetailed(incoming, late);
    expect(lateResult).toMatchObject({
      ok: false, restored: true, failedKey: CAREER_KEY, reason: 'write-failed',
      touched: ['uplandin.3d.quality', 'uplandin.3d.sound', SIGNATURE_HUNT_STAMP_KEY, CAREER_KEY],
    });
    expect(late.data).toEqual(initial);

    let stampWrites = 0;
    const unrestored = store(initial, (key, _value, phase) => {
      if (key === SIGNATURE_HUNT_STAMP_KEY && phase === 'set') {
        stampWrites++;
        return stampWrites === 1 ? 'write-then-throw' : stampWrites === 2 ? 'throw' : null;
      }
      return null;
    });
    const unrestoredResult = applySaveDetailed(incoming, unrestored);
    expect(unrestoredResult).toMatchObject({ ok: false, restored: false, failedKey: SIGNATURE_HUNT_STAMP_KEY, reason: 'write-failed' });
    expect(unrestoredResult.message).toContain('wouldn’t undo every change');
    expect(unrestored.data[SIGNATURE_HUNT_STAMP_KEY]).toBe(JSON.stringify(home(5, 150)));
    expect(unrestored.data['uplandin.3d.quality']).toBe('high');

    const inner = store(initial);
    const readBlocked: StorageLike = {
      getItem(key) { if (key === SIGNATURE_HUNT_STAMP_KEY) throw new Error('blocked'); return inner.getItem(key); },
      setItem(key, value) { inner.setItem(key, value); },
      removeItem(key) { inner.removeItem(key); },
    };
    const blockedResult = applySaveDetailed(incoming, readBlocked);
    expect(blockedResult).toMatchObject({ ok: false, restored: true, touched: [], reason: 'unavailable' });
    expect(blockedResult.message).toContain('profile');
    expect(inner.data).toEqual(initial);
    expect(inner.writeCount()).toBe(0);

    const blockedExport = exportSaveResult(readBlocked);
    expect(blockedExport).toMatchObject({ ok: false, status: 'unavailable' });
  });
});
