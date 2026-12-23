import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addDogToKennel, CAREER_KEY, CAREER_RECOVERY_KEY, emptyCareer, loadCareer, newRecordId, protectCorruptCareerRaw, readCareerRecoveries, readCareerState,
  saveCareerResult, setHomeRegion, type Career, type StorageLike,
} from '../src/game/career';
import {
  applySave, applySaveDetailed, exportSave, exportSaveResult, isRawRecoveryFileName, isRawRecoveryText, parseSave,
  RAW_RECOVERY_IMPORT_REFUSAL, rawRecoveryFileName, SAVE_APP, SAVE_VERSION, type SaveFile,
} from '../src/game/saveFile';
import { saveTransferSection } from '../src/three/saveTransfer';
import type { CareerJournalEntry } from '../src/game/huntJournal';
import { resetCareerSaveRecoveryForTest, resolveCareerSaveFailure, saveSettledHuntPhoto, showCareerSaveFailure } from '../src/three/careerRecovery';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import { Hunt3DSystem } from '../src/three/subsystems/hunt3d';
import type { Ctx } from '../src/three/engine';
import { TrainingSession, type TrainingConfig } from '../src/game/training';
import { FieldInterface } from '../src/three/fieldInterface';
import { parseHuntLaunch } from '../src/game/gameplayMode';

afterEach(() => {
  resetCareerSaveRecoveryForTest();
  vi.unstubAllGlobals();
});

const PROBE_KEY = 'uplandin.storage.probe.v1';
type FaultAction = 'throw' | 'ignore' | 'write-then-throw' | null;
interface FaultOptions {
  fault?: (targetWrite: number, key: string, value: string, phase: 'set' | 'remove') => FaultAction;
}

/** In-memory storage with injected failures. Probe traffic is never faulted or counted. */
function faultStore(initial: Record<string, string> = {}, options: FaultOptions = {}) {
  const data: Record<string, string> = { ...initial };
  const log: { phase: 'set' | 'remove'; key: string; value: string }[] = [];
  let targetWrites = 0;
  const step = (phase: 'set' | 'remove', key: string, value: string): FaultAction => {
    if (key === PROBE_KEY) return null;
    targetWrites++;
    log.push({ phase, key, value });
    return options.fault?.(targetWrites, key, value, phase) ?? null;
  };
  const storage: StorageLike & { data: Record<string, string>; log: typeof log; get targetWrites(): number } = {
    data, log,
    get targetWrites() { return targetWrites; },
    get length() { return Object.keys(data).length; },
    key: (index: number) => Object.keys(data)[index] ?? null,
    getItem: key => data[key] ?? null,
    setItem(key, value) {
      const action = step('set', key, value);
      if (action === 'ignore' || action === 'throw') {
        if (action === 'throw') throw new Error('QuotaExceededError');
        return;
      }
      data[key] = value;
      if (action === 'write-then-throw') throw new Error('QuotaExceededError');
    },
    removeItem(key) {
      const action = step('remove', key, '');
      if (action === 'throw') throw new Error('QuotaExceededError');
      delete data[key];
    },
  };
  return storage;
}

const journalEntry = (huntNumber: number): CareerJournalEntry => ({
  huntNumber, areaId: 'quail-fields', date: { season: 2, week: 9 }, retrieved: 1,
  downed: 2, escaped: 3, pointFlushes: 2, doubles: 1, henDowns: 0, hunterXp: 5,
  dogs: [{ name: 'Millie', breedId: 'gsp' }],
});

function careerWithDog(hunts = 0, recentHunts?: CareerJournalEntry[]): Career {
  const { career } = addDogToKennel(setHomeRegion(emptyCareer(), 'southern-plains'), 'Millie', 'gsp');
  return { ...career, hunts, recentHunts };
}

const saveFile = (career: Career, settings: Record<string, string> = {}): SaveFile => ({
  app: SAVE_APP, version: SAVE_VERSION, exportedAt: '2026-12-20T12:00:00.000Z', career, settings,
});

describe('career reads distinguish absence, corruption and blocked storage', () => {
  it('reports none, corrupt and unavailable distinctly while legacy and malformed v1 data stay safe', () => {
    const empty = faultStore();
    expect(readCareerState(empty)).toMatchObject({ status: 'none', raw: null });
    expect(loadCareer(empty)).toEqual(emptyCareer());

    const broken = faultStore({ [CAREER_KEY]: '{not json' });
    expect(readCareerState(broken)).toMatchObject({ status: 'corrupt', raw: '{not json' });
    expect(loadCareer(broken)).toEqual(emptyCareer());

    const malformed = faultStore({ [CAREER_KEY]: JSON.stringify({ version: 2, hunts: 2, kennel: 'nope' }) });
    expect(readCareerState(malformed).status).toBe('corrupt');

    const blocked: StorageLike = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
    expect(readCareerState(blocked)).toMatchObject({ status: 'unavailable' });
    expect(loadCareer(blocked)).toEqual(emptyCareer());

    const legacy = faultStore({ [CAREER_KEY]: JSON.stringify({ hunts: 4, downed: 7, escaped: 3, areas: { 'quail-fields': { hunts: 4, downed: 7, escaped: 3, best: 2 } } }) });
    const loaded = readCareerState(legacy);
    expect(loaded.status).toBe('ok');
    expect(loadCareer(legacy)).toMatchObject({ hunts: 4, downed: 7, escaped: 3 });
  });

  it('never exports blank data over a corrupt or unreadable career, and still exports legacy saves', () => {
    const corrupt = faultStore({ [CAREER_KEY]: '{not json' });
    const failed = exportSaveResult(corrupt);
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.status).toBe('corrupt');
    expect(() => exportSave(corrupt)).toThrow(/can’t be read/);

    const blocked: StorageLike = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    const unavailable = exportSaveResult(blocked);
    expect(unavailable).toMatchObject({ ok: false, status: 'unavailable' });

    const fresh = exportSaveResult(faultStore());
    expect(fresh.ok).toBe(true);
    if (fresh.ok) expect(fresh.save.career.hunts).toBe(0);

    const legacy = faultStore({ [CAREER_KEY]: JSON.stringify({ hunts: 4, downed: 7, escaped: 3, areas: {} }) });
    const old = exportSaveResult(legacy);
    expect(old.ok).toBe(true);
    if (!old.ok) return;
    expect(old.save.career.hunts).toBe(4);
    expect(parseSave(JSON.stringify(old.save)).ok).toBe(true);
  });
});

describe('career writes are verified and protect unreadable data', () => {
  it('reports the first failed write and succeeds cleanly on retry', () => {
    let failFirst = true;
    const store = faultStore({}, { fault: (n) => failFirst && n === 1 ? (failFirst = false, 'throw') : null });
    const career = careerWithDog(3);
    const failed = saveCareerResult(career, store);
    expect(failed).toMatchObject({ ok: false, reason: 'write-failed' });
    expect(store.data[CAREER_KEY]).toBeUndefined();
    expect(store.targetWrites).toBe(1);

    const saved = saveCareerResult(career, store);
    expect(saved.ok).toBe(true);
    expect(readCareerState(store)).toMatchObject({ status: 'ok' });
    expect(loadCareer(store)).toEqual(career);
  });

  it('restores the previous career when a throwing write landed partially, and reports when it cannot', () => {
    const oldCareer = careerWithDog(2);
    const oldRaw = JSON.stringify(oldCareer);
    const store = faultStore({ [CAREER_KEY]: oldRaw }, {
      fault: n => n === 1 ? 'write-then-throw' : null,
    });
    const result = saveCareerResult(careerWithDog(9), store);
    expect(result).toMatchObject({ ok: false, reason: 'write-failed' });
    expect(store.data[CAREER_KEY]).toBe(oldRaw);
    expect(store.targetWrites).toBe(2);

    const second = faultStore({ [CAREER_KEY]: oldRaw }, {
      fault: (n) => n === 1 ? 'write-then-throw' : n === 2 ? 'throw' : null,
    });
    const unrestored = saveCareerResult(careerWithDog(9), second);
    expect(unrestored).toMatchObject({ ok: false, reason: 'restore-failed' });
    expect(second.data[CAREER_KEY]).not.toBe(oldRaw);
  });

  it('refuses to replace unreadable data when the recovery copy cannot be written', () => {
    const raw = '{broken career';
    const blockedBackup = faultStore({ [CAREER_KEY]: raw }, { fault: (_n, key) => key.startsWith(CAREER_RECOVERY_KEY) ? 'throw' : null });
    const refused = saveCareerResult(careerWithDog(1), blockedBackup);
    expect(refused).toMatchObject({ ok: false, reason: 'backup-failed' });
    expect(blockedBackup.data[CAREER_KEY]).toBe(raw);
    expect(blockedBackup.data[CAREER_RECOVERY_KEY]).toBeUndefined();

    const store = faultStore({ [CAREER_KEY]: raw, [CAREER_RECOVERY_KEY]: 'older corrupt copy' });
    const career = careerWithDog(5);
    const saved = saveCareerResult(career, store);
    expect(saved.ok).toBe(true);
    expect(saved.backedUpRaw).toBe(true);
    expect(saved.recoveryKey).toBeTruthy();
    expect(saved.recoveryKey).not.toBe(CAREER_RECOVERY_KEY);
    expect(store.data[CAREER_RECOVERY_KEY]).toBe('older corrupt copy');
    expect(store.data[saved.recoveryKey!]).toBe(raw);
    expect(loadCareer(store)).toEqual(career);
  });
});

describe('save import is recoverable all-or-nothing', () => {
  it('round-trips settings and a legacy career into a fresh device', () => {
    const store = faultStore({ 'uplandin.3d.quality': 'high' });
    const read = parseSave(JSON.stringify(saveFile(careerWithDog(2), { 'uplandin.3d.quality': 'lite', 'uplandin.3d.sound': 'off' })));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const result = applySaveDetailed(read.save, store);
    expect(result).toMatchObject({ ok: true, restored: true });
    expect(store.data['uplandin.3d.quality']).toBe('lite');
    expect(store.data['uplandin.3d.sound']).toBe('off');
    expect(loadCareer(store).hunts).toBe(2);
    expect(applySave(read.save, faultStore())).toBe(true);
  });

  it('rolls back everything when the first write or the career write (nth) fails', () => {
    const oldCareer = careerWithDog(4);
    const oldRaw = JSON.stringify(oldCareer);
    const incoming = saveFile(careerWithDog(9), { 'uplandin.3d.quality': 'lite', 'uplandin.3d.sound': 'off' });

    const first = faultStore({ [CAREER_KEY]: oldRaw, 'uplandin.3d.quality': 'high' }, { fault: n => n === 1 ? 'throw' : null });
    const firstResult = applySaveDetailed(incoming, first);
    expect(firstResult).toMatchObject({ ok: false, restored: true, failedKey: 'uplandin.3d.quality', reason: 'write-failed' });
    expect(first.data).toEqual({ [CAREER_KEY]: oldRaw, 'uplandin.3d.quality': 'high' });

    const nth = faultStore({ [CAREER_KEY]: oldRaw, 'uplandin.3d.quality': 'high' }, { fault: n => n === 3 ? 'throw' : null });
    const nthResult = applySaveDetailed(incoming, nth);
    expect(nthResult).toMatchObject({ ok: false, restored: true, failedKey: CAREER_KEY });
    expect(nthResult.touched).toEqual(['uplandin.3d.quality', 'uplandin.3d.sound', CAREER_KEY]);
    expect(nth.data).toEqual({ [CAREER_KEY]: oldRaw, 'uplandin.3d.quality': 'high' });
  });

  it('rolls back when a write is ignored or read-back differs, and admits when rollback fails', () => {
    const oldCareer = careerWithDog(4), oldRaw = JSON.stringify(oldCareer);
    let careerWrites = 0;
    const ignored = faultStore({ [CAREER_KEY]: oldRaw, 'uplandin.3d.quality': 'high' }, {
      fault: (_n, key) => {
        if (key !== CAREER_KEY) return null;
        careerWrites++;
        return careerWrites === 1 ? 'ignore' : null;
      },
    });
    const ignoredResult = applySaveDetailed(saveFile(careerWithDog(9), { 'uplandin.3d.quality': 'lite' }), ignored);
    expect(ignoredResult).toMatchObject({ ok: false, restored: true, failedKey: CAREER_KEY, reason: 'verify-failed' });
    expect(ignored.data).toEqual({ [CAREER_KEY]: oldRaw, 'uplandin.3d.quality': 'high' });

    // Write 1 updates quality, write 2 (career) throws, write 3 restores the old
    // career, write 4 fails to restore quality. The report must not claim nothing changed.
    const rollbackFails = faultStore({ [CAREER_KEY]: oldRaw, 'uplandin.3d.quality': 'high' }, {
      fault: n => n === 2 || n === 4 ? 'throw' : null,
    });
    const partial = applySaveDetailed(saveFile(careerWithDog(9), { 'uplandin.3d.quality': 'lite' }), rollbackFails);
    expect(partial.ok).toBe(false);
    expect(partial.restored).toBe(false);
    expect(partial.message).toContain('wouldn’t undo every change');
    expect(rollbackFails.data[CAREER_KEY]).toBe(oldRaw);
    expect(rollbackFails.data['uplandin.3d.quality']).toBe('lite');
  });

  it('handles restricted storage in preflight and protects corrupt data before replacing it', () => {
    const blocked: StorageLike = {
      getItem: () => null,
      setItem: () => { throw new Error('SecurityError'); },
      removeItem: () => { throw new Error('SecurityError'); },
    };
    const denied = applySaveDetailed(saveFile(careerWithDog(3), { 'uplandin.3d.quality': 'lite' }), blocked);
    expect(denied).toMatchObject({ ok: false, restored: true, touched: [], reason: 'unavailable' });

    const corruptRaw = '{old unreadable career';
    const backupBlocked = faultStore({ [CAREER_KEY]: corruptRaw }, { fault: (_n, key) => key.startsWith(CAREER_RECOVERY_KEY) ? 'throw' : null });
    const refused = applySaveDetailed(saveFile(careerWithDog(3)), backupBlocked);
    expect(refused).toMatchObject({ ok: false, restored: true, touched: [], reason: 'backup-failed' });
    expect(backupBlocked.data[CAREER_KEY]).toBe(corruptRaw);

    const recoverable = faultStore({ [CAREER_KEY]: corruptRaw });
    const imported = applySaveDetailed(saveFile(careerWithDog(6)), recoverable);
    expect(imported.ok).toBe(true);
    expect(imported.recoveryKey).toBe(CAREER_RECOVERY_KEY);
    expect(recoverable.data[CAREER_RECOVERY_KEY]).toBe(corruptRaw);
    expect(loadCareer(recoverable).hunts).toBe(6);
  });
});

describe('tailgate photo writes only to its recorded hunt', () => {
  const print = 'data:image/webp;base64,AAAA';

  it('attaches to the latest stored career without wiping newer hunts', () => {
    const settled = { ...careerWithDog(2, [journalEntry(2), journalEntry(1)]) };
    const newer = { ...careerWithDog(3, [journalEntry(3), journalEntry(2), journalEntry(1)]), date: { season: 2, week: 11 } };
    const store = faultStore({ [CAREER_KEY]: JSON.stringify(newer) });
    expect(saveSettledHuntPhoto(settled, 2, print, store)).toBe(true);
    const saved = loadCareer(store);
    expect(saved.hunts).toBe(3);
    expect(saved.date).toEqual(newer.date);
    expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([3, 2, 1]);
    expect(saved.recentHunts![1].photo).toBe(print);
    expect(saved.recentHunts![0].photo).toBeUndefined();
  });

  it('refuses stale settlement, missing hunt, mismatched record, corrupt data and failed writes', () => {
    const settled = careerWithDog(2, [journalEntry(2), journalEntry(1)]);
    const stale = faultStore({ [CAREER_KEY]: JSON.stringify(careerWithDog(1, [journalEntry(1)])) });
    expect(saveSettledHuntPhoto(settled, 2, print, stale)).toBe(false);
    expect(stale.targetWrites).toBe(0);
    expect(stale.data[CAREER_KEY]).not.toContain(print);

    const mismatched = faultStore({ [CAREER_KEY]: JSON.stringify(careerWithDog(2, [journalEntry(2), journalEntry(1)])) });
    // Same hunt number, different recorded date/content: never attach over another history.
    const changed = { ...settled, recentHunts: [{ ...journalEntry(2), date: { season: 2, week: 10 } }, journalEntry(1)] };
    expect(saveSettledHuntPhoto(changed, 2, print, mismatched)).toBe(false);
    expect(mismatched.targetWrites).toBe(0);

    const corrupt = faultStore({ [CAREER_KEY]: '{broken' });
    expect(saveSettledHuntPhoto(settled, 2, print, corrupt)).toBe(false);
    expect(corrupt.targetWrites).toBe(0);
    expect(corrupt.data[CAREER_KEY]).toBe('{broken');

    const current = JSON.stringify({ ...careerWithDog(2, [journalEntry(2), journalEntry(1)]) });
    const failing = faultStore({ [CAREER_KEY]: current }, { fault: () => 'throw' });
    expect(saveSettledHuntPhoto(settled, 2, print, failing)).toBe(false);
    expect(failing.data[CAREER_KEY]).toBe(current);
  });
});

describe('hunt and training retries never double-award', () => {
  function huntWithCareer(data: Record<string, string>, writes: { count: number; failNext: boolean }) {
    const storage: StorageLike = {
      getItem: key => data[key] ?? null,
      setItem(key, value) {
        writes.count++;
        if (writes.failNext) { writes.failNext = false; throw new Error('QuotaExceededError'); }
        data[key] = value;
      },
      removeItem(key) { delete data[key]; },
    };
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('location', { search: '?area=quail-fields&seed=17&play=career' });
    const ctx = {
      camera: { position: { x: 0, z: 40 }, rotation: { y: Math.PI } },
      events: new EventTarget(),
      get: () => ({ setHuntHeading: () => {}, setPose: () => {} }),
    } as unknown as Ctx;
    const hunt = new Hunt3DSystem(new LandscapeModel(getArea('quail-fields')));
    hunt.init(ctx);
    hunt.endHunt();
    return { hunt, storage };
  }

  it('keeps a failed hunt retryable without duplicating it, then stops writing', () => {
    const career = { ...careerWithDog(1, [journalEntry(1)]) };
    const data: Record<string, string> = { [CAREER_KEY]: JSON.stringify(career) };
    const writes = { count: 0, failNext: true };
    const { hunt } = huntWithCareer(data, writes);

    const first = hunt.settleCareer();
    expect(first?.career.hunts).toBe(1 + 1);
    expect(loadCareer().hunts).toBe(1);
    expect(data[CAREER_KEY]).toBe(JSON.stringify(career));
    expect(writes.count).toBe(1);

    const retried = hunt.settleCareer();
    expect(writes.count).toBe(2);
    expect(retried?.career.hunts).toBe(2);
    const stored = loadCareer();
    expect(stored.hunts).toBe(2);
    expect(stored.recentHunts!.map(row => row.huntNumber)).toEqual([2, 1]);

    expect(hunt.settleCareer()).toBe(retried);
    expect(writes.count).toBe(2);
    expect(loadCareer().hunts).toBe(2);
  });

  it('re-reads later progress on retry instead of overwriting it with the stale snapshot', () => {
    const career = careerWithDog(1, [journalEntry(1)]);
    const data: Record<string, string> = { [CAREER_KEY]: JSON.stringify(career) };
    const writes = { count: 0, failNext: true };
    const { hunt } = huntWithCareer(data, writes);
    hunt.settleCareer();
    expect(loadCareer().hunts).toBe(1);

    // Another tab records hunts 2 and 3 before the retry.
    const otherTab = { ...career, hunts: 3, date: { season: 2, week: 13 }, recentHunts: [journalEntry(3), journalEntry(2), journalEntry(1)] };
    data[CAREER_KEY] = JSON.stringify(otherTab);
    const retried = hunt.settleCareer();
    expect(retried?.career.hunts).toBe(4);
    expect(retried?.career.date).toEqual({ season: 2, week: 14 });
    const stored = loadCareer();
    expect(stored.hunts).toBe(4);
    expect(stored.recentHunts!.map(row => row.huntNumber)).toEqual([4, 3, 2, 1]);
  });

  it('keeps a failed training reward retryable and credits its session once', () => {
    const base = careerWithDog(0);
    const data: Record<string, string> = { [CAREER_KEY]: JSON.stringify(base) };
    const writes = { count: 0, failNext: true };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data[key] ?? null,
      setItem(key: string, value: string) {
        writes.count++;
        if (writes.failNext) { writes.failNext = false; throw new Error('QuotaExceededError'); }
        data[key] = value;
      },
      removeItem(key: string) { delete data[key]; },
    });
    const config: TrainingConfig = { drill: 'planted-birds', mode: 'career', difficulty: 'foundation', cover: 'light', wind: 'breezy', seed: 9107 };
    const hunt = new Hunt3DSystem(new LandscapeModel(getArea('quail-fields'))) as unknown as {
      training: TrainingSession; trainingStarted: { season: number; week: number }; careerDogIds: (string | null)[];
      settleTraining(): ReturnType<typeof import('../src/game/training').settleTraining> | null;
    };
    hunt.training = new TrainingSession(config, getArea('quail-fields'), 'session-retry');
    hunt.trainingStarted = { ...base.date };
    hunt.careerDogIds = [base.activeDogId];
    expect(hunt.settleTraining()).not.toBeNull();
    expect(writes.count).toBe(1);
    expect(data[CAREER_KEY]).toBe(JSON.stringify(base));
    const retried = hunt.settleTraining();
    expect(writes.count).toBe(2);
    expect(retried?.career.kennel[0].training?.sessionIds).toEqual(['session-retry']);
    expect(retried?.career.kennel[0].training?.sessions).toBe(1);
    const again = hunt.settleTraining();
    expect(again).toBe(retried);
    expect(writes.count).toBe(2);
    const stored = loadCareer();
    expect(stored.kennel[0].training?.sessionIds).toEqual(['session-retry']);
    expect(stored.kennel[0].training?.sessions).toBe(1);
  });
});

class FakeElement {
  id = ''; className = ''; textContent = ''; type = ''; value = ''; href = ''; download = ''; open?: boolean; hidden = false; disabled = false;
  dataset: Record<string, string> = {}; style: Record<string, string> = {}; attrs: Record<string, string> = {};
  children: FakeElement[] = []; listeners: Record<string, ((event: unknown) => void)[]> = {}; removed = false;
  clicked = false; focused = false;
  constructor(readonly tagName = 'div') {}
  append(...items: (FakeElement | string)[]) { for (const item of items) if (typeof item !== 'string') this.children.push(item); }
  setAttribute(name: string, value: string) { this.attrs[name] = String(value); }
  addEventListener(name: string, fn: (event: unknown) => void) { (this.listeners[name] ??= []).push(fn); }
  replaceChildren(...items: FakeElement[]) { this.children = items; }
  focus() { this.focused = true; }
  click() { if (this.disabled) return; this.clicked = true; for (const fn of this.listeners.click ?? []) fn({ preventDefault() {}, detail: 1 }); }
  remove() { this.removed = true; }
  find(id: string): FakeElement | null {
    if (this.id === id) return this;
    for (const child of this.children) { const hit = child.find(id); if (hit) return hit; }
    return null;
  }
  all(tagName: string): FakeElement[] {
    const found: FakeElement[] = this.tagName === tagName ? [this] : [];
    for (const child of this.children) found.push(...child.all(tagName));
    return found;
  }
}

function installFakeDom() {
  const body = new FakeElement('body');
  const created: FakeElement[] = [];
  vi.stubGlobal('document', {
    body,
    createElement: (tag: string) => { const element = new FakeElement(tag); created.push(element); return element; },
    getElementById: (id: string) => body.find(id),
  });
  return { body, created };
}

function installBlobUrls() {
  const blobs = new Map<string, Blob>();
  let next = 0;
  const createObjectURL = vi.fn((blob: Blob) => { const url = `blob:test-${++next}`; blobs.set(url, blob); return url; });
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
  return { blobs, createObjectURL, revokeObjectURL, downloads: (created: FakeElement[]) => created.filter(element => element.tagName === 'a' && element.clicked) };
}

async function fire(element: FakeElement, type: string) {
  for (const fn of element.listeners[type] ?? []) await fn({ preventDefault() { /* noop */ } });
}

describe('shotgun choice persistence is visible and retryable', () => {
  it('keeps the equipped choice, offers a local copy, then saves the latest career on retry', () => {
    vi.useFakeTimers();
    try {
      const body = new FakeElement('body');
      const elements: Record<string, FakeElement> = {};
      for (const id of ['shotgun-setting', 'shotgun-options', 'shotgun-equipped', 'shotgun-rack', 'shotgun-status']) elements[id] = new FakeElement();
      vi.stubGlobal('document', {
        body,
        createElement: (tag: string) => new FakeElement(tag),
        getElementById: (id: string) => elements[id] ?? body.find(id),
      });
      const career = { ...careerWithDog(5), hunter: { ...careerWithDog(5).hunter, level: 10, shotgunId: 'remington-870' } };
      const data: Record<string, string> = { [CAREER_KEY]: JSON.stringify(career) };
      let failNext = true, writes = 0;
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => data[key] ?? null,
        setItem: (key: string, value: string) => {
          writes++;
          if (failNext) { failNext = false; throw new Error('QuotaExceededError'); }
          data[key] = value;
        },
        removeItem: (key: string) => { delete data[key]; },
      });
      const createObjectURL = vi.fn(() => 'blob:test'), revokeObjectURL = vi.fn();
      vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
      const location = { search: '?play=career&area=quail-fields&seed=57', href: 'http://localhost/index3d.html?play=career&area=quail-fields&seed=57' };
      vi.stubGlobal('location', location);
      vi.stubGlobal('history', { replaceState: vi.fn() });
      let equipped = 'remington-870';
      const gun = { equippedGunId: () => equipped, equipGun: vi.fn((_ctx: unknown, id: string) => { equipped = id; return true; }) };
      const ui = Object.assign(Object.create(FieldInterface.prototype), {
        engine: {
          ctx: { paused: true, get: () => gun, events: new EventTarget() },
          renderOnce: vi.fn(),
        },
        falconry: false, launch: parseHuntLaunch(location.search), entered: true,
        readyState: true, complete: false, lostContext: false, menuSelects: undefined,
      }) as { changeShotgun(id: string): void };
      ui.changeShotgun('side-by-side');
      expect(gun.equipGun).toHaveBeenCalledOnce();
      expect(equipped).toBe('side-by-side');
      expect(writes).toBe(1);
      expect(data[CAREER_KEY]).toBe(JSON.stringify(career));
      const root = body.find('career-save-notice')!;
      expect(root).toBeTruthy();
      expect(root.hidden).toBe(false);
      expect(root.dataset.state).toBe('error');
      expect(root.find('career-save-message')!.textContent).toBe('Your shotgun choice didn’t save.');

      root.find('career-save-export')!.click();
      expect(createObjectURL).toHaveBeenCalledOnce();
      expect(root.find('career-save-status')!.textContent).toContain('Copy downloaded');
      vi.advanceTimersByTime(5000);

      root.find('career-save-retry')!.click();
      expect(writes).toBe(2);
      expect(root.dataset.state).toBe('saved');
      expect(root.find('career-save-message')!.textContent).toContain('shotgun choice is set');
      expect(loadCareer().hunter.shotgunId).toBe('side-by-side');
      vi.advanceTimersByTime(5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never overwrites an unreadable career with the empty fallback when equipping a gun', () => {
    const body = new FakeElement('body');
    const elements: Record<string, FakeElement> = {};
    for (const id of ['shotgun-setting', 'shotgun-options', 'shotgun-equipped', 'shotgun-rack', 'shotgun-status']) elements[id] = new FakeElement();
    vi.stubGlobal('document', {
      body,
      createElement: (tag: string) => new FakeElement(tag),
      getElementById: (id: string) => elements[id] ?? body.find(id),
    });
    const raw = '{unreadable career';
    const data: Record<string, string> = { [CAREER_KEY]: raw };
    let writes = 0;
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data[key] ?? null,
      setItem: (key: string, value: string) => { writes++; data[key] = value; },
      removeItem: (key: string) => { delete data[key]; },
    });
    vi.stubGlobal('location', { search: '?play=career&area=quail-fields&seed=57', href: 'http://localhost/index3d.html' });
    vi.stubGlobal('history', { replaceState: vi.fn() });
    const gun = { equippedGunId: () => 'remington-870', equipGun: vi.fn(() => true) };
    const ui = Object.assign(Object.create(FieldInterface.prototype), {
      engine: { ctx: { paused: true, get: () => gun, events: new EventTarget() }, renderOnce: vi.fn() },
      falconry: false, launch: parseHuntLaunch('?play=career&area=quail-fields&seed=57'), entered: true,
      readyState: true, complete: false, lostContext: false, menuSelects: undefined,
    }) as { changeShotgun(id: string): void };
    ui.changeShotgun('remington-870');
    expect(gun.equipGun).toHaveBeenCalledOnce();
    expect(writes).toBe(0);
    expect(data[CAREER_KEY]).toBe(raw);
    expect(body.find('career-save-notice')!.hidden).toBe(false);
  });
});

describe('raw damaged-data recovery copies', () => {
  it('names recovery files distinctly from saves and refuses to import them', () => {
    const name = rawRecoveryFileName(new Date(2026, 11, 20, 15, 45, 1));
    expect(name).toBe('uplandin-recovery-raw-2026-12-20-154501.txt');
    expect(isRawRecoveryFileName(name)).toBe(true);
    expect(isRawRecoveryFileName('uplandin-recovery-raw-2026-12-20-154501-copy-2.txt')).toBe(true);
    expect(isRawRecoveryFileName('uplandin-save-2026-12-20.json')).toBe(false);

    const raw = JSON.stringify({ version: 2, hunts: 3, kennel: [], hunter: { level: 2, xp: 5, shotgunId: 'remington-870' },
      regionsUnlocked: ['southern-plains'], areas: {}, activeDogId: null, braceDogId: null, homeRegionId: null, date: { season: 1, week: 2 } });
    expect(isRawRecoveryText(raw)).toBe(true);
    expect(parseSave(raw)).toEqual({ ok: false, message: RAW_RECOVERY_IMPORT_REFUSAL });

    const normal = JSON.stringify(saveFile(careerWithDog(2)));
    expect(isRawRecoveryText(normal)).toBe(false);
    expect(parseSave(normal).ok).toBe(true);
  });

  it('keeps every distinct damaged copy under a non-colliding key and lists them newest first', () => {
    const stamp = 1_700_000_000_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(stamp);
    try {
      const store = faultStore({
        [CAREER_RECOVERY_KEY]: 'first damaged text',
        [`${CAREER_RECOVERY_KEY}.${stamp}`]: 'second damaged text',
      });
      expect(protectCorruptCareerRaw(store, 'third damaged text'))
        .toEqual({ ok: true, key: `${CAREER_RECOVERY_KEY}.${stamp}.1` });
      expect(protectCorruptCareerRaw(store, 'fourth damaged text'))
        .toEqual({ ok: true, key: `${CAREER_RECOVERY_KEY}.${stamp}.2` });
      expect(protectCorruptCareerRaw(store, 'second damaged text'))
        .toEqual({ ok: true, key: `${CAREER_RECOVERY_KEY}.${stamp}` });
      expect(store.data[CAREER_RECOVERY_KEY]).toBe('first damaged text');
      expect(store.data[`${CAREER_RECOVERY_KEY}.${stamp}`]).toBe('second damaged text');

      const copies = readCareerRecoveries(store);
      expect(copies.map(copy => copy.raw)).toEqual([
        'fourth damaged text', 'third damaged text', 'second damaged text', 'first damaged text',
      ]);
      expect(copies[0].savedAt).toBe(stamp);
      expect(copies[3]).toMatchObject({ key: CAREER_RECOVERY_KEY, savedAt: null });
    } finally {
      clock.mockRestore();
    }
  });

  it('downloads a damaged career byte-for-byte as a .txt backup, retains it beside older copies, and keeps Export blocked', async () => {
    vi.useFakeTimers();
    try {
      const { created } = installFakeDom();
      const { blobs, downloads } = installBlobUrls();
      const raw = '{original damaged career\n with text that must stay exact';
      const older = '{older damaged copy';
      const store = faultStore({ [CAREER_KEY]: raw, [CAREER_RECOVERY_KEY]: older });
      vi.stubGlobal('localStorage', store);
      const section = saveTransferSection() as unknown as FakeElement;
      const recovery = section.find('save-recovery')!;
      expect(recovery.hidden).toBe(false);
      expect(recovery.find('save-recovery-current')!.textContent).toBe('Download damaged data (.txt)');
      expect(recovery.all('p').some(p => p.textContent.includes('not a normal save') && p.textContent.includes('can’t be imported'))).toBe(true);

      section.find('save-export')!.click();
      expect(downloads(created)).toHaveLength(0);
      expect(section.find('save-status')!.textContent).toContain('can’t be read');

      recovery.find('save-recovery-current')!.click();
      const first = downloads(created);
      expect(first).toHaveLength(1);
      expect(isRawRecoveryFileName(first[0].download)).toBe(true);
      expect(first[0].download).toMatch(/-original\.txt$/);
      expect(blobs.get(first[0].href)?.size).toBeGreaterThan(0);
      expect(await blobs.get(first[0].href)!.text()).toBe(raw);
      expect(section.find('save-status')!.textContent).toContain('not a normal save');
      // The earlier damaged copy is untouched and a new non-colliding copy holds the current raw text.
      expect(store.data[CAREER_RECOVERY_KEY]).toBe(older);
      expect(readCareerRecoveries(store).some(copy => copy.key !== CAREER_RECOVERY_KEY && copy.raw === raw)).toBe(true);
      expect(recovery.all('details')).toHaveLength(1);
      expect(recovery.find('save-recovery-download-1')).toBeTruthy();
      recovery.find('save-recovery-download-1')!.click();
      const second = downloads(created);
      expect(second).toHaveLength(2);
      expect(second[1].download).toMatch(/-copy-1\.txt$/);
      expect(await blobs.get(second[1].href)!.text()).toBe(older);
      vi.advanceTimersByTime(5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the normal save-transfer view clean, but offers collapsed recovery backups beside a new career', () => {
    const { created } = installFakeDom();
    const { blobs, downloads } = installBlobUrls();
    vi.stubGlobal('localStorage', faultStore({ [CAREER_KEY]: JSON.stringify(careerWithDog(2)) }));
    const clean = saveTransferSection() as unknown as FakeElement;
    expect(clean.find('save-recovery')!.hidden).toBe(true);
    expect(clean.all('details')).toHaveLength(0);

    const damaged = '{damaged old career that was replaced by a new one';
    const freshCareer = careerWithDog(0);
    const store = faultStore({ [CAREER_KEY]: JSON.stringify(freshCareer), [CAREER_RECOVERY_KEY]: damaged });
    vi.stubGlobal('localStorage', store);
    const section = saveTransferSection() as unknown as FakeElement;
    const recovery = section.find('save-recovery')!;
    expect(recovery.hidden).toBe(false);
    expect(recovery.find('save-recovery-current')).toBeNull();
    const details = recovery.all('details')[0];
    expect(details).toBeTruthy();
    expect(details.open).toBeUndefined();
    expect(details.all('summary')[0].textContent).toBe('Recovery backups (1)');
    recovery.find('save-recovery-download-1')!.click();
    const anchors = downloads(created);
    expect(anchors).toHaveLength(1);
    expect(isRawRecoveryFileName(anchors[0].download)).toBe(true);
    expect(blobs.get(anchors[0].href)).toBeTruthy();
    expect(store.data[CAREER_KEY]).toBe(JSON.stringify(freshCareer));
  });

  it('refuses recovery files and renamed raw career text in Import save, even beside a new career', async () => {
    installFakeDom();
    const raw = JSON.stringify({ version: 2, hunts: 1, kennel: [], hunter: { level: 1, xp: 2, shotgunId: 'remington-870' },
      regionsUnlocked: ['southern-plains'], areas: {}, activeDogId: null, braceDogId: null, homeRegionId: null, date: { season: 1, week: 2 } });
    const newCareer = JSON.stringify(careerWithDog(0));
    const store = faultStore({ [CAREER_KEY]: newCareer });
    vi.stubGlobal('localStorage', store);
    const section = saveTransferSection() as unknown as FakeElement;
    const file = section.find('save-file')!;
    const status = section.find('save-status')!;
    (file as unknown as { files: unknown[] }).files = [{ name: 'uplandin-recovery-raw-2026-12-20-154501.txt', size: raw.length, text: async () => raw }];
    await fire(file, 'change');
    expect(status.textContent).toBe(RAW_RECOVERY_IMPORT_REFUSAL);
    expect(section.find('save-confirm')!.hidden).toBe(true);
    expect(store.data[CAREER_KEY]).toBe(newCareer);
    expect(store.targetWrites).toBe(0);

    (file as unknown as { files: unknown[] }).files = [{ name: 'notes.json', size: raw.length, text: async () => raw }];
    await fire(file, 'change');
    expect(status.textContent).toBe(RAW_RECOVERY_IMPORT_REFUSAL);
    expect(section.find('save-confirm')!.hidden).toBe(true);
    expect(store.data[CAREER_KEY]).toBe(newCareer);

    const normal = JSON.stringify(saveFile(careerWithDog(2)));
    (file as unknown as { files: unknown[] }).files = [{ name: 'uplandin-save-2026-12-20.json', size: normal.length, text: async () => normal }];
    await fire(file, 'change');
    const confirm = section.find('save-confirm')!;
    expect(confirm.hidden).toBe(false);
    expect(section.find('save-replace')!.className).toBe('secondary');
    expect(section.find('save-replace')!.focused).toBe(false);
    expect(store.data[CAREER_KEY]).toBe(newCareer);
    // No id marks the safe default; it carries the primary style and focus.
    const keep = confirm.all('button').find(button => button.textContent === 'Keep this one')!;
    expect(keep.className).toBe('primary');
    expect(keep.focused).toBe(true);
    keep.click();
    expect(confirm.hidden).toBe(true);
    expect(store.data[CAREER_KEY]).toBe(newCareer);
  });

  it('exposes the raw damaged-data download from the failure notice without offering a blank normal copy', async () => {
    vi.useFakeTimers();
    try {
      const { body, created } = installFakeDom();
      const { blobs, downloads } = installBlobUrls();
      const raw = '{unreadable career from notice';
      const store = faultStore({ [CAREER_KEY]: raw });
      vi.stubGlobal('localStorage', store);
      showCareerSaveFailure({ message: 'Your hunt didn’t save.', successMessage: 'Saved.', retry: () => false });
      const root = body.find('career-save-notice')!;
      expect(root.find('career-save-export')!.hidden).toBe(true);
      const rawButton = root.find('career-save-raw-export')!;
      expect(rawButton.hidden).toBe(false);
      rawButton.click();
      const anchors = downloads(created);
      expect(anchors).toHaveLength(1);
      expect(isRawRecoveryFileName(anchors[0].download)).toBe(true);
      expect(await blobs.get(anchors[0].href)!.text()).toBe(raw);
      expect(root.find('career-save-status')!.textContent).toContain('repair only');
      expect(readCareerRecoveries(store).some(copy => copy.raw === raw)).toBe(true);
      vi.advanceTimersByTime(5000);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('integration edge cases: rollback copy, ambiguous writes, vanishing base and pending photos', () => {
  function mutableCareerStore(base: Career, options: { failNext?: boolean } = {}) {
    const data: Record<string, string> = { [CAREER_KEY]: JSON.stringify(base) };
    const state = { writes: 0, failNext: options.failNext ?? false, readBlocked: false };
    const store: StorageLike & { data: Record<string, string>; state: typeof state } = {
      data, state,
      getItem(key) {
        if (key === CAREER_KEY && state.readBlocked) throw new Error('blocked');
        return data[key] ?? null;
      },
      setItem(key, value) {
        state.writes++;
        if (key === CAREER_KEY && state.failNext) { state.failNext = false; throw new Error('QuotaExceededError'); }
        data[key] = value;
      },
      removeItem(key) { delete data[key]; },
    };
    return store;
  }

  /** First career write lands on disk, read-back lies and restoring throws. */
  function ambiguousCareerStore(base: Career) {
    const initialRaw = JSON.stringify(base);
    const data: Record<string, string> = { [CAREER_KEY]: initialRaw };
    let phase: 'initial' | 'verify' | 'restore' = 'initial';
    let healed = false;
    let writes = 0;
    const store: StorageLike & { data: Record<string, string>; reads: () => number; writes: () => number; heal: () => void } = {
      data,
      reads: () => 0,
      writes: () => writes,
      heal: () => { healed = true; phase = 'initial'; },
      getItem(key) {
        if (key !== CAREER_KEY) return data[key] ?? null;
        if (!healed && phase === 'verify') { phase = 'restore'; return initialRaw; }
        return data[key] ?? null;
      },
      setItem(key, value) {
        if (key !== CAREER_KEY) { data[key] = value; return; }
        writes++;
        if (!healed && phase === 'restore') throw new Error('restore refused');
        data[key] = value;
        if (!healed && phase === 'initial') phase = 'verify';
      },
      removeItem(key) { delete data[key]; },
    };
    return store;
  }

  function careerHunt(career: Career, search = '?area=quail-fields&seed=17&play=career') {
    vi.stubGlobal('location', { search });
    const ctx = {
      camera: { position: { x: 0, z: 40 }, rotation: { y: Math.PI } },
      events: new EventTarget(),
      get: () => ({ setHuntHeading: () => {}, setPose: () => {} }),
    } as unknown as Ctx;
    const hunt = new Hunt3DSystem(new LandscapeModel(getArea('quail-fields')));
    hunt.init(ctx);
    hunt.endHunt();
    return hunt;
  }

  function trainingHuntOn(career: Career, hunt = new Hunt3DSystem(new LandscapeModel(getArea('quail-fields')))) {
    const config: TrainingConfig = { drill: 'planted-birds', mode: 'career', difficulty: 'foundation', cover: 'light', wind: 'breezy', seed: 9107 };
    const target = hunt as unknown as {
      training: TrainingSession; trainingStarted: { season: number; week: number }; careerDogIds: (string | null)[];
      careerBaseSnapshot: Career | null; careerLaunchInstanceId: string | null;
      settleTraining(): ReturnType<typeof import('../src/game/training').settleTraining> | null;
    };
    target.training = new TrainingSession(config, getArea('quail-fields'), 'session-edge');
    for (let round = 0; round < 3; round++) {
      target.training.results.push({ drill: 'planted-birds', score: 100, seconds: 20, completed: true, note: '' });
    }
    target.trainingStarted = { ...career.date };
    target.careerDogIds = [career.activeDogId];
    const launchId = career.instanceId ?? newRecordId();
    target.careerBaseSnapshot = { ...career, instanceId: launchId };
    target.careerLaunchInstanceId = launchId;
    return target;
  }

  const thumb = 'data:image/webp;base64,AAAA';

  it('keeps the failed-rollback warning when the relabelled Close button is clicked', async () => {
    installFakeDom();
    const oldCareer = careerWithDog(4);
    const oldRaw = JSON.stringify(oldCareer);
    const store = faultStore({ [CAREER_KEY]: oldRaw, 'uplandin.3d.quality': 'high' }, {
      fault: n => n === 2 || n === 4 ? 'throw' : null,
    });
    vi.stubGlobal('localStorage', store);
    const section = saveTransferSection() as unknown as FakeElement;
    const file = section.find('save-file')!;
    const incoming = JSON.stringify(saveFile(careerWithDog(9), { 'uplandin.3d.quality': 'lite' }));
    (file as unknown as { files: unknown[] }).files = [{ name: 'incoming.json', size: incoming.length, text: async () => incoming }];
    await fire(file, 'change');
    const confirm = section.find('save-confirm')!;
    expect(confirm.hidden).toBe(false);
    await fire(section.find('save-replace')!, 'click');
    const status = section.find('save-status')!;
    expect(status.textContent).toContain('wouldn’t undo every change');
    expect(section.find('save-replace')!.disabled).toBe(true);
    const keep = section.find('save-keep')!;
    expect(keep.textContent).toBe('Close');
    expect(keep.focused).toBe(true);
    keep.click();
    expect(confirm.hidden).toBe(true);
    expect(status.textContent).toContain('wouldn’t undo every change');
    expect(status.textContent).not.toBe('Nothing was changed.');
    expect(store.data['uplandin.3d.quality']).toBe('lite');
    expect(store.data[CAREER_KEY]).toBe(oldRaw);
  });

  it('recognizes an ambiguous landed hunt write instead of double-crediting and keeps newer progress', () => {
    const base = careerWithDog(1, [journalEntry(1)]);
    const store = ambiguousCareerStore(base);
    vi.stubGlobal('localStorage', store);
    const hunt = careerHunt(base);

    const first = hunt.settleCareer();
    expect(first?.career.hunts).toBe(2);
    expect(loadCareer().hunts).toBe(2);
    // One write landed; the attempted restore is the second setItem call.
    expect(store.writes()).toBe(2);

    // Another tab records hunt 3 after the ambiguous write actually landed.
    const landed = JSON.parse(store.data[CAREER_KEY]) as Career;
    const newer = { ...landed, hunts: 3, date: { season: 1, week: 2 }, recentHunts: [journalEntry(3), ...(landed.recentHunts ?? [])] };
    store.data[CAREER_KEY] = JSON.stringify(newer);

    const retried = hunt.settleCareer();
    expect(retried?.career.hunts).toBe(2);
    expect(store.writes()).toBe(2);
    expect(loadCareer().hunts).toBe(3);
    expect(loadCareer().recentHunts!.map(row => row.huntNumber)).toEqual([3, 2, 1]);
    expect(hunt.settleCareer()).toBe(retried);
    expect(store.writes()).toBe(2);
  });

  it('attaches the queued tailgate photo after an ambiguous settlement without adding a second hunt', () => {
    vi.useFakeTimers();
    try {
      installFakeDom(); installBlobUrls();
      const base = careerWithDog(1, [journalEntry(1)]);
      const store = ambiguousCareerStore(base);
      vi.stubGlobal('localStorage', store);
      const hunt = careerHunt(base);
      expect(hunt.settleCareer()?.career.hunts).toBe(2);
      expect(store.writes()).toBe(2);
      store.heal();

      // The automatic photo path calls settleCareer again, then stores the print.
      const settled = hunt.settleCareer();
      expect(settled?.career.hunts).toBe(2);
      expect(store.writes()).toBe(2);
      expect(hunt.attachTailgatePhoto(thumb)).toBe(true);
      const saved = loadCareer();
      expect(saved.hunts).toBe(2);
      expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([2, 1]);
      expect(saved.recentHunts![0].photo).toBe(thumb);
      expect(store.writes()).toBe(3);
      vi.advanceTimersByTime(5000);
    } finally { vi.useRealTimers(); }
  });

  it('credits an ambiguous training session once and keeps it idempotent on retry', () => {
    const base = careerWithDog(0);
    const store = ambiguousCareerStore(base);
    vi.stubGlobal('localStorage', store);
    const hunt = trainingHuntOn(base);
    const first = hunt.settleTraining();
    const saved = JSON.parse(store.data[CAREER_KEY]) as Career;
    expect(saved.kennel[0].training?.sessionIds).toEqual(['session-edge']);
    expect(saved.kennel[0].training?.sessions).toBe(1);
    expect(first?.career.kennel[0].training?.sessionIds).toEqual(['session-edge']);
    expect(store.writes()).toBe(2);

    // Add newer unrelated progress, then retry: no second credit, no overwrite.
    const newer = { ...saved, hunts: 4, recentHunts: [journalEntry(4)] };
    store.data[CAREER_KEY] = JSON.stringify(newer);
    const retried = hunt.settleTraining();
    expect(retried).toBe(first);
    expect(store.writes()).toBe(2);
    const after = loadCareer();
    expect(after.hunts).toBe(4);
    expect(after.recentHunts!.map(row => row.huntNumber)).toEqual([4]);
    expect(after.kennel[0].training?.sessions).toBe(1);
    expect(after.kennel[0].training?.sessionIds).toEqual(['session-edge']);
  });

  it('offers a safe-launch pending copy when the hunt base becomes corrupt, then recovers after repair', async () => {
    vi.useFakeTimers();
    try {
      const { body, created } = installFakeDom();
      const { blobs, downloads } = installBlobUrls();
      const base = careerWithDog(1, [journalEntry(1)]);
      const store = mutableCareerStore(base);
      vi.stubGlobal('localStorage', store);
      const hunt = careerHunt(base);
      store.data[CAREER_KEY] = '{corrupt during hunt';

      const pending = hunt.settleCareer();
      expect(pending?.career.hunts).toBe(2);
      expect(store.state.writes).toBe(0);
      expect(store.data[CAREER_KEY]).toBe('{corrupt during hunt');
      const root = body.find('career-save-notice')!;
      expect(root.hidden).toBe(false);
      expect(root.dataset.state).toBe('error');
      expect(root.find('career-save-message')!.textContent).toBe('Your hunt didn’t save.');
      expect(root.find('career-save-export')!.hidden).toBe(false);
      expect(root.find('career-save-raw-export')!.hidden).toBe(false);
      expect(root.find('career-save-detail')!.textContent).toContain('can’t be read');

      root.find('career-save-export')!.click();
      const anchors = downloads(created);
      expect(anchors).toHaveLength(1);
      const exported = JSON.parse(await blobs.get(anchors[0].href)!.text());
      expect(exported.career.hunts).toBe(2);
      expect(exported.career.recentHunts!.map((row: { huntNumber: number }) => row.huntNumber)).toEqual([2, 1]);

      // An automatic retry while still corrupt must not overwrite unknown data.
      expect(hunt.settleCareer()?.career.hunts).toBe(2);
      expect(store.state.writes).toBe(0);
      expect(store.data[CAREER_KEY]).toBe('{corrupt during hunt');

      store.data[CAREER_KEY] = JSON.stringify(base);
      const recovered = hunt.settleCareer();
      expect(recovered?.career.hunts).toBe(2);
      expect(store.state.writes).toBe(1);
      expect(loadCareer().hunts).toBe(2);
      expect(loadCareer().recentHunts!.map(row => row.huntNumber)).toEqual([2, 1]);
      expect(root.dataset.state).toBe('saved');
      vi.advanceTimersByTime(5000);
    } finally { vi.useRealTimers(); }
  });

  it('handles blocked or vanished storage without writes, and refuses to credit a changed dog', () => {
    const base = careerWithDog(1, [journalEntry(1)]);
    const store = mutableCareerStore(base);
    vi.stubGlobal('localStorage', store);
    const hunt = careerHunt(base);
    store.state.readBlocked = true;
    const pending = hunt.settleCareer();
    expect(pending?.career.hunts).toBe(2);
    expect(store.state.writes).toBe(0);
    expect(JSON.parse(store.data[CAREER_KEY]).hunts).toBe(1);
    // Retry while blocked still writes nothing.
    expect(hunt.settleCareer()?.career.hunts).toBe(2);
    expect(store.state.writes).toBe(0);
    store.state.readBlocked = false;
    expect(hunt.settleCareer()?.career.hunts).toBe(2);
    expect(store.state.writes).toBe(1);
    expect(loadCareer().hunts).toBe(2);

    // Fresh hunt: the stored career is replaced by another kennel's dog.
    const base2 = careerWithDog(3, [journalEntry(3)]);
    const store2 = mutableCareerStore(base2);
    vi.stubGlobal('localStorage', store2);
    const hunt2 = careerHunt(base2);
    // A different career reuses the generic `dog-1` id; never credit that stranger.
    const other = addDogToKennel(emptyCareer(), 'Other Dog', 'english-setter').career;
    store2.data[CAREER_KEY] = JSON.stringify(other);
    const fallback = hunt2.settleCareer();
    expect(fallback?.career.hunts).toBe(4);
    expect(store2.state.writes).toBe(0);
    expect(loadCareer().kennel.map(dog => dog.name)).toEqual(['Other Dog']);
    expect(hunt2.settleCareer()?.career.hunts).toBe(4);
    expect(store2.state.writes).toBe(0);

    // Disappeared mid-hunt: pending copy is offered, storage is not recreated.
    const base3 = careerWithDog(2, [journalEntry(2)]);
    const store3 = mutableCareerStore(base3);
    vi.stubGlobal('localStorage', store3);
    const hunt3 = careerHunt(base3);
    delete store3.data[CAREER_KEY];
    const fallback3 = hunt3.settleCareer();
    expect(fallback3?.career.hunts).toBe(3);
    expect(store3.state.writes).toBe(0);
    expect(store3.data[CAREER_KEY]).toBeUndefined();
    expect(hunt3.settleCareer()?.career.hunts).toBe(3);
    expect(store3.state.writes).toBe(0);
  });

  it('refuses a stale retry over a replaced same-name career, keeps the hunt exportable, and merges only with its own lineage', async () => {
    vi.useFakeTimers();
    try {
      const { body, created } = installFakeDom();
      const { blobs, downloads } = installBlobUrls();
      const base = careerWithDog(3, [journalEntry(3)]);
      const store = mutableCareerStore(base);
      vi.stubGlobal('localStorage', store);
      const hunt = careerHunt(base);
      store.data[CAREER_KEY] = '{corrupt before retry';
      expect(hunt.settleCareer()?.career.hunts).toBe(4);
      const root = body.find('career-save-notice')!;

      // A different new career happens to reuse dog-1 with the same name, breed and birth season.
      const stranger = careerWithDog(0);
      store.data[CAREER_KEY] = JSON.stringify(stranger);
      expect(hunt.settleCareer()?.career.hunts).toBe(4);
      expect(store.state.writes).toBe(0);
      expect(loadCareer()).toEqual(stranger);
      expect(root.find('career-save-message')!.textContent).toBe('Your hunt didn’t save.');
      expect(root.find('career-save-detail')!.textContent).toContain('changed since this hunt started');
      expect(root.find('career-save-export')!.hidden).toBe(false);
      root.find('career-save-export')!.click();
      const copy = JSON.parse(await blobs.get(downloads(created)[0].href)!.text());
      expect(copy.career.hunts).toBe(4);
      expect(copy.career.recentHunts.map((row: { huntNumber: number }) => row.huntNumber)).toEqual([4, 3]);

      // Restoring the right career but from an older, rewound point is also refused.
      const older = careerWithDog(2, [journalEntry(2)]);
      store.data[CAREER_KEY] = JSON.stringify(older);
      expect(hunt.settleCareer()?.career.hunts).toBe(4);
      expect(store.state.writes).toBe(0);
      expect(loadCareer()).toEqual(older);

      // A genuinely later state of the same career is preserved and receives the hunt exactly once.
      const advanced = { ...base, hunts: 4, areas: { 'quail-fields': { hunts: 4, downed: 0, escaped: 0, best: 0 } },
        date: { season: 1, week: 1 }, recentHunts: [journalEntry(4), ...(base.recentHunts ?? [])] };
      store.data[CAREER_KEY] = JSON.stringify(advanced);
      const merged = hunt.settleCareer();
      expect(merged?.career.hunts).toBe(5);
      expect(store.state.writes).toBe(1);
      const saved = loadCareer();
      expect(saved.hunts).toBe(5);
      expect(saved.date).toEqual({ season: 1, week: 2 });
      expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([5, 4, 3]);
      expect(root.dataset.state).toBe('saved');
      vi.advanceTimersByTime(5000);
    } finally { vi.useRealTimers(); }
  });

  it('refuses stale training retry over a replaced career and preserves an independently advanced own career', () => {
    const base = careerWithDog(2, [journalEntry(2)]);
    const store = mutableCareerStore(base);
    vi.stubGlobal('localStorage', store);
    const hunt = trainingHuntOn(base);
    store.data[CAREER_KEY] = '{corrupt before training retry';
    const pending = hunt.settleTraining();
    expect(pending?.career.kennel[0].training?.sessionIds).toEqual(['session-edge']);
    const stranger = careerWithDog(0);
    store.data[CAREER_KEY] = JSON.stringify(stranger);
    expect(hunt.settleTraining()).toBe(pending);
    expect(store.state.writes).toBe(0);
    expect(loadCareer()).toEqual(stranger);

    const advanced = { ...base, hunts: 3, areas: { 'quail-fields': { hunts: 3, downed: 0, escaped: 0, best: 0 } },
      recentHunts: [journalEntry(3), ...(base.recentHunts ?? [])] };
    store.data[CAREER_KEY] = JSON.stringify(advanced);
    expect(hunt.settleTraining()?.career.kennel[0].training?.sessionIds).toEqual(['session-edge']);
    expect(store.state.writes).toBe(1);
    const saved = loadCareer();
    expect(saved.hunts).toBe(3);
    expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([3, 2]);
    expect(saved.kennel[0].training?.sessions).toBe(1);
    expect(saved.kennel[0].training?.sessionIds).toEqual(['session-edge']);
  });

  it('offers the affected training session as an importable copy when storage cannot take it', async () => {
    vi.useFakeTimers();
    try {
      const { body, created } = installFakeDom();
      const { blobs, downloads } = installBlobUrls();
      const base = careerWithDog(0);
      const store = mutableCareerStore(base);
      vi.stubGlobal('localStorage', store);
      const hunt = trainingHuntOn(base);
      store.data[CAREER_KEY] = '{corrupt before training copy';
      expect(hunt.settleTraining()?.career.kennel[0].training?.sessionIds).toEqual(['session-edge']);
      expect(store.state.writes).toBe(0);
      const root = body.find('career-save-notice')!;
      expect(root.find('career-save-export')!.hidden).toBe(false);
      root.find('career-save-export')!.click();
      const copy = JSON.parse(await blobs.get(downloads(created)[0].href)!.text());
      expect(copy.career.kennel[0].training.sessionIds).toEqual(['session-edge']);
      expect(store.data[CAREER_KEY]).toBe('{corrupt before training copy');
      vi.advanceTimersByTime(5000);
    } finally { vi.useRealTimers(); }
  });

  it('keeps training pending from its launch snapshot when storage becomes corrupt, without writing', () => {
    const base = careerWithDog(0);
    const store = mutableCareerStore(base);
    vi.stubGlobal('localStorage', store);
    const hunt = trainingHuntOn(base);
    store.data[CAREER_KEY] = '{corrupt before training settlement';
    const pending = hunt.settleTraining();
    expect(pending?.career.kennel[0].training?.sessionIds).toEqual(['session-edge']);
    expect(store.state.writes).toBe(0);
    expect(store.data[CAREER_KEY]).toBe('{corrupt before training settlement');
    // Still corrupt on retry: no fallback write.
    expect(hunt.settleTraining()).toBe(pending);
    expect(store.state.writes).toBe(0);
    // Once readable, settlement writes the session exactly once.
    store.data[CAREER_KEY] = JSON.stringify(base);
    expect(hunt.settleTraining()?.career.kennel[0].training?.sessionIds).toEqual(['session-edge']);
    expect(store.state.writes).toBe(1);
    expect(loadCareer().kennel[0].training?.sessions).toBe(1);
  });

  it('retains the tailgate print through hunt retry and includes it in the pending copy', async () => {
    vi.useFakeTimers();
    try {
      const { body, created } = installFakeDom();
      const { blobs, downloads } = installBlobUrls();
      const base = careerWithDog(1, [journalEntry(1)]);
      const store = mutableCareerStore(base, { failNext: true });
      vi.stubGlobal('localStorage', store);
      const hunt = careerHunt(base);
      expect(hunt.settleCareer()?.career.hunts).toBe(2);
      expect(store.state.writes).toBe(1);
      expect(JSON.parse(store.data[CAREER_KEY]).hunts).toBe(1);
      expect(hunt.attachTailgatePhoto(thumb)).toBe(false);
      const root = body.find('career-save-notice')!;
      root.find('career-save-export')!.click();
      const pendingFile = JSON.parse(await blobs.get(downloads(created)[0].href)!.text());
      expect(pendingFile.career.hunts).toBe(2);
      expect(pendingFile.career.recentHunts[0].photo).toBe(thumb);

      root.find('career-save-retry')!.click();
      expect(store.state.writes).toBe(2);
      expect(root.dataset.state).toBe('saved');
      expect(root.find('career-save-message')!.textContent).toContain('field photo');
      const saved = loadCareer();
      expect(saved.hunts).toBe(2);
      expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([2, 1]);
      expect(saved.recentHunts![0].photo).toBe(thumb);
      vi.advanceTimersByTime(5000);
    } finally { vi.useRealTimers(); }
  });

  it('retries a failed photo write without recomputing the hunt and preserves a newer tab hunt', async () => {
    vi.useFakeTimers();
    try {
      const { body, created } = installFakeDom();
      const { blobs, downloads } = installBlobUrls();
      const base = careerWithDog(1, [journalEntry(1)]);
      const store = mutableCareerStore(base);
      vi.stubGlobal('localStorage', store);
      const hunt = careerHunt(base);
      expect(hunt.settleCareer()?.career.hunts).toBe(2);
      expect(loadCareer().hunts).toBe(2);
      expect(store.state.writes).toBe(1);

      store.state.failNext = true;
      expect(hunt.attachTailgatePhoto(thumb)).toBe(false);
      expect(store.state.writes).toBe(2);
      const root = body.find('career-save-notice')!;
      expect(root.dataset.state).toBe('error');
      expect(root.find('career-save-message')!.textContent).toBe('Your field photo didn’t save.');
      expect(root.find('career-save-export')!.hidden).toBe(false);
      expect(loadCareer().hunts).toBe(2);
      expect(loadCareer().recentHunts![0].photo).toBeUndefined();

      // Another tab records hunt 3 while the print is still pending.
      const newer = { ...loadCareer(), hunts: 3, date: { season: 1, week: 2 }, recentHunts: [journalEntry(3), ...(loadCareer().recentHunts ?? [])] };
      store.data[CAREER_KEY] = JSON.stringify(newer);

      // First retry fails again; its pending copy must contain the newer hunt plus the photo.
      store.state.failNext = true;
      root.find('career-save-retry')!.click();
      expect(root.dataset.state).toBe('error');
      expect(root.find('career-save-message')!.textContent).toBe('Your field photo didn’t save.');
      root.find('career-save-export')!.click();
      const pendingAnchors = downloads(created);
      const pendingFile = JSON.parse(await blobs.get(pendingAnchors.at(-1)!.href)!.text());
      expect(pendingFile.career.hunts).toBe(3);
      expect(pendingFile.career.recentHunts.map((row: { huntNumber: number }) => row.huntNumber)).toEqual([3, 2, 1]);
      expect(pendingFile.career.recentHunts[1].photo).toBe(thumb);

      root.find('career-save-retry')!.click();
      expect(root.dataset.state).toBe('saved');
      expect(root.find('career-save-message')!.textContent).toContain('field photo');
      const saved = loadCareer();
      expect(saved.hunts).toBe(3);
      expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([3, 2, 1]);
      expect(saved.recentHunts![0].photo).toBeUndefined();
      expect(saved.recentHunts![1].photo).toBe(thumb);
      vi.advanceTimersByTime(5000);
    } finally { vi.useRealTimers(); }
  });

  // Stable local career/settlement identities and training conflict safety.
  it('keeps legacy v1/v2 saves without ids exportable and stamps only new records on settlement', () => {
    const legacyV1 = { version: 1, hunts: 4, downed: 7, escaped: 2, areas: { 'quail-fields': { hunts: 4, downed: 7, escaped: 2, best: 3 } } };
    const legacyStore = faultStore({ [CAREER_KEY]: JSON.stringify(legacyV1) });
    const state = readCareerState(legacyStore);
    expect(state.status).toBe('ok');
    expect('instanceId' in state.career).toBe(false);
    const exported = exportSaveResult(legacyStore);
    expect(exported.ok).toBe(true);
    if (exported.ok) {
      expect(exported.save.version).toBe(1);
      expect('instanceId' in exported.save.career).toBe(false);
      expect(parseSave(JSON.stringify(exported.save)).ok).toBe(true);
    }
    expect(saveCareerResult(state.career, legacyStore).ok).toBe(true);
    expect('instanceId' in loadCareer(legacyStore)).toBe(false);
    expect(loadCareer(legacyStore).hunts).toBe(4);

    // A legacy v2 save gets an instance id and a settlement id only for the new hunt.
    const legacyV2 = { ...careerWithDog(1, [journalEntry(1)]) } as Career;
    delete legacyV2.instanceId;
    legacyV2.recentHunts = [journalEntry(1)];
    const store = mutableCareerStore(legacyV2);
    vi.stubGlobal('localStorage', store);
    const hunt = careerHunt(loadCareer(store));
    expect(hunt.settleCareer()?.career.hunts).toBe(2);
    const saved = loadCareer(store);
    expect(typeof saved.instanceId).toBe('string');
    expect(saved.instanceId).not.toBe('');
    expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([2, 1]);
    expect(typeof saved.recentHunts![0].id).toBe('string');
    expect(saved.recentHunts![1].id).toBeUndefined();
  });

  it('rejects a zero-progress reset career with the same default name, breed and week', () => {
    const base = careerWithDog(0);
    const store = mutableCareerStore(base);
    vi.stubGlobal('localStorage', store);
    const hunt = careerHunt(base);
    const reset = careerWithDog(0);
    expect(base.kennel[0].name).toBe(reset.kennel[0].name);
    expect(reset.instanceId).toBeTruthy();
    expect(reset.instanceId).not.toBe(base.instanceId);
    store.data[CAREER_KEY] = JSON.stringify(reset);

    const pending = hunt.settleCareer();
    expect(pending?.career.hunts).toBe(1);
    expect(store.state.writes).toBe(0);
    expect(loadCareer()).toEqual(reset);
    expect(loadCareer().hunts).toBe(0);
    expect(hunt.settleCareer()?.career.hunts).toBe(1);
    expect(store.state.writes).toBe(0);
    expect(loadCareer().instanceId).toBe(reset.instanceId);
  });

  it('keeps a pending photo bound to its settlement id when another tab advances the same career', () => {
    vi.useFakeTimers();
    try {
      const { body } = installFakeDom();
      const base = careerWithDog(1, [journalEntry(1)]);
      const store = mutableCareerStore(base, { failNext: true });
      vi.stubGlobal('localStorage', store);
      const hunt = careerHunt(base);
      const pending = hunt.settleCareer();
      expect(pending?.career.hunts).toBe(2);
      const settlementId = pending!.career.recentHunts![0].id;
      expect(typeof settlementId).toBe('string');
      expect(hunt.attachTailgatePhoto(thumb)).toBe(false);

      // Tab B independently records hunt 2 while this photo is still pending.
      const advanced = { ...base, hunts: 2, areas: { 'quail-fields': { hunts: 2, downed: 0, escaped: 0, best: 0 } },
        date: { season: 1, week: 1 }, recentHunts: [journalEntry(2), ...(base.recentHunts ?? [])] };
      store.data[CAREER_KEY] = JSON.stringify(advanced);

      const retried = hunt.settleCareer();
      expect(retried?.career.hunts).toBe(3);
      const saved = loadCareer();
      expect(saved.hunts).toBe(3);
      expect(saved.date).toEqual({ season: 1, week: 2 });
      expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([3, 2, 1]);
      // The hunt was re-dated to slot after tab B's progress; its photo followed its id.
      expect(saved.recentHunts![0].id).toBe(settlementId);
      expect(saved.recentHunts![0].date).toEqual({ season: 1, week: 1 });
      expect(saved.recentHunts![0].photo).toBe(thumb);
      expect(saved.recentHunts!.filter(row => row.photo).length).toBe(1);
      expect(body.find('career-save-notice')!.dataset.state).toBe('saved');
      vi.advanceTimersByTime(5000);
    } finally { vi.useRealTimers(); }
  });

  it('keeps both identical two-tab hunts and puts each photo only on its own settlement', () => {
    const base = careerWithDog(0);
    const store = mutableCareerStore(base);
    vi.stubGlobal('localStorage', store);
    const huntB = careerHunt(base);
    const huntA = careerHunt(base);

    store.state.failNext = true;
    const pendingB = huntB.settleCareer();
    expect(pendingB?.career.hunts).toBe(1);
    const idB = pendingB!.career.recentHunts![0].id;
    expect(typeof idB).toBe('string');
    expect(huntB.attachTailgatePhoto(thumb)).toBe(false);

    // Tab A (same starting career/week, identical zero-bird hunt) lands first.
    const resultA = huntA.settleCareer();
    expect(resultA?.career.hunts).toBe(1);
    const idA = resultA!.career.recentHunts![0].id;
    expect(typeof idA).toBe('string');
    expect(idA).not.toBe(idB);
    expect(loadCareer().hunts).toBe(1);

    // Tab B retries: it must not mistake A's identical entry for its own.
    const retriedB = huntB.settleCareer();
    expect(retriedB?.career.hunts).toBe(2);
    const saved = loadCareer();
    expect(saved.hunts).toBe(2);
    expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([2, 1]);
    expect(saved.recentHunts!.map(row => row.id)).toEqual([idB, idA]);
    expect(saved.recentHunts![0].photo).toBe(thumb);
    expect(saved.recentHunts![1].photo).toBeUndefined();
    expect(saved.recentHunts!.filter(row => row.photo).length).toBe(1);
  });

  it('refuses to merge training after another tab advances the week, keeps the launch copy exportable, then recovers on the original base', async () => {
    vi.useFakeTimers();
    try {
      const { body, created } = installFakeDom();
      const { blobs, downloads } = installBlobUrls();
      const base = careerWithDog(0);
      const store = mutableCareerStore(base, { failNext: true });
      vi.stubGlobal('localStorage', store);
      const hunt = trainingHuntOn(base);
      const intended = hunt.settleTraining();
      expect(intended?.career.kennel[0].training?.sessionIds).toEqual(['session-edge']);
      expect(Object.values(intended!.gained).some(value => (value ?? 0) > 0)).toBe(true);
      expect(store.state.writes).toBe(1);
      expect(JSON.parse(store.data[CAREER_KEY])).toEqual(base);
      const root = body.find('career-save-notice')!;

      const advanced = { ...base, hunts: 1, areas: { 'quail-fields': { hunts: 1, downed: 0, escaped: 0, best: 0 } },
        date: { season: 1, week: 1 }, recentHunts: [journalEntry(1)] };
      store.data[CAREER_KEY] = JSON.stringify(advanced);
      expect(hunt.settleTraining()).toBe(intended);
      expect(store.state.writes).toBe(1);
      const unchanged = loadCareer();
      expect(unchanged.date.week).toBe(1);
      expect(unchanged.kennel[0].training).toBeUndefined();
      expect(unchanged.recentHunts!.map(row => row.huntNumber)).toEqual([1]);
      expect(root.dataset.state).toBe('error');
      expect(root.find('career-save-message')!.textContent).toBe('Your training didn’t save.');
      expect(root.find('career-save-detail')!.textContent).toContain('Another tab changed the calendar');
      expect(root.find('career-save-export')!.hidden).toBe(false);
      root.find('career-save-export')!.click();
      const copy = JSON.parse(await blobs.get(downloads(created)[0].href)!.text());
      expect(copy.career.date.week).toBe(0);
      expect(copy.career.kennel[0].training.sessionIds).toEqual(['session-edge']);

      // Returning to the original base allows the same pending session to save once.
      store.data[CAREER_KEY] = JSON.stringify(base);
      expect(hunt.settleTraining()?.career.kennel[0].training?.sessionIds).toEqual(['session-edge']);
      expect(store.state.writes).toBe(2);
      expect(root.dataset.state).toBe('saved');
      expect(loadCareer().kennel[0].training?.sessions).toBe(1);
      vi.advanceTimersByTime(5000);
    } finally { vi.useRealTimers(); }
  });

  it('refuses to write unchanged training when another tab spent the weekly budget and explains the conflict', async () => {
    vi.useFakeTimers();
    try {
      const { body, created } = installFakeDom();
      const { blobs, downloads } = installBlobUrls();
      const base = careerWithDog(0);
      const store = mutableCareerStore(base, { failNext: true });
      vi.stubGlobal('localStorage', store);
      const hunt = trainingHuntOn(base);
      const intended = hunt.settleTraining();
      expect(intended).not.toBeNull();
      expect(store.state.writes).toBe(1);
      const root = body.find('career-save-notice')!;

      const consumedDog = { ...base.kennel[0], training: {
        season: base.date.season, week: base.date.week, skillXp: 16, dogXp: 8, sessions: 1, sessionIds: ['other-session'],
      } };
      const consumed = { ...base, kennel: [consumedDog] };
      store.data[CAREER_KEY] = JSON.stringify(consumed);

      expect(hunt.settleTraining()).toBe(intended);
      expect(store.state.writes).toBe(1);
      const stored = loadCareer();
      expect(stored.kennel[0].training).toEqual(consumedDog.training);
      expect(stored.kennel[0].training!.sessionIds).toEqual(['other-session']);
      expect(stored.kennel[0].training!.sessions).toBe(1);
      expect(root.dataset.state).toBe('error');
      expect(root.find('career-save-detail')!.textContent).toContain('Another tab changed the calendar or used this week’s training time');
      expect(root.find('career-save-export')!.hidden).toBe(false);
      root.find('career-save-export')!.click();
      const copy = JSON.parse(await blobs.get(downloads(created)[0].href)!.text());
      expect(copy.career.kennel[0].training.sessionIds).toEqual(['session-edge']);
      expect(copy.career.date).toEqual(base.date);
      vi.advanceTimersByTime(5000);
    } finally { vi.useRealTimers(); }
  });

  function legacyPlayerCareer(hunts = 0) {
    const journal = hunts ? Array.from({ length: hunts }, (_, index) => journalEntry(hunts - index)) : undefined;
    const built = careerWithDog(hunts, journal);
    const legacy: Career = { ...built, hunter: { ...built.hunter, level: 5, xp: 435, shotgunId: 'remington-870' } };
    delete legacy.instanceId;
    return legacy;
  }

  function legacyFieldUi(hunt: Hunt3DSystem) {
    const dom = installFakeDom();
    for (const id of ['shotgun-setting', 'shotgun-options', 'shotgun-equipped', 'shotgun-rack', 'shotgun-status']) {
      const element = new FakeElement(); element.id = id; dom.body.append(element);
    }
    const location = { search: '?play=career&area=quail-fields&seed=57', href: 'http://localhost/index3d.html?play=career' };
    vi.stubGlobal('location', location);
    vi.stubGlobal('history', { replaceState: vi.fn() });
    let equipped = 'remington-870';
    const gun = { equippedGunId: () => equipped, equipGun: vi.fn((_ctx: unknown, id: string) => { equipped = id; return true; }) };
    const engine = {
      ctx: { paused: true, get: (id: string) => id === 'hunt3d' ? hunt : gun, events: new EventTarget() },
      renderOnce: vi.fn(),
    };
    const ui = Object.assign(Object.create(FieldInterface.prototype), {
      engine, falconry: false, signatureCard: null, launch: parseHuntLaunch(location.search), entered: true,
      readyState: true, complete: false, lostContext: false, menuSelects: undefined, capture: false,
    }) as unknown as { changeShotgun(id: string): void };
    return { ...dom, gun, engine, ui };
  }

  it('legacy id-less player equips a shotgun in Pause, then finishes one hunt with equip and photo preserved', () => {
    const legacy = legacyPlayerCareer(2);
    const store = mutableCareerStore(legacy);
    vi.stubGlobal('localStorage', store);
    const hunt = careerHunt(legacy);
    const { body, ui, gun } = legacyFieldUi(hunt);
    ui.changeShotgun('over-under');
    expect(gun.equipGun).toHaveBeenCalledOnce();
    const edited = loadCareer();
    expect(edited.hunter.shotgunId).toBe('over-under');
    expect(typeof edited.instanceId).toBe('string');
    expect(edited.hunts).toBe(2);
    expect(body.find('career-save-notice')).toBeNull();

    const settled = hunt.settleCareer();
    expect(settled?.career.hunts).toBe(3);
    expect(settled?.career.hunter.shotgunId).toBe('over-under');
    expect(hunt.attachTailgatePhoto(thumb)).toBe(true);
    const saved = loadCareer();
    expect(saved.hunts).toBe(3);
    expect(saved.date).toEqual({ season: 1, week: 1 });
    expect(saved.hunter.shotgunId).toBe('over-under');
    expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([3, 2, 1]);
    expect(saved.recentHunts![0].photo).toBe(thumb);
    expect(saved.recentHunts!.filter(row => row.photo).length).toBe(1);
    expect(typeof saved.recentHunts![0].id).toBe('string');
    expect(saved.recentHunts!.slice(1).every(row => row.id === undefined)).toBe(true);
    expect(body.find('career-save-notice')).toBeNull();
  });

  it('legacy id-less player retries a failed equip, then finishes one hunt without a spurious conflict', () => {
    vi.useFakeTimers();
    try {
      const legacy = legacyPlayerCareer(0);
      const store = mutableCareerStore(legacy, { failNext: true });
      vi.stubGlobal('localStorage', store);
      const hunt = careerHunt(legacy);
      const { body, ui, gun } = legacyFieldUi(hunt);
      ui.changeShotgun('over-under');
      expect(gun.equipGun).toHaveBeenCalledOnce();
      expect(store.state.writes).toBe(1);
      const failed = loadCareer();
      expect(failed.hunter.shotgunId).toBe('remington-870');
      expect(failed.instanceId).toBeUndefined();
      const root = body.find('career-save-notice')!;
      expect(root.dataset.state).toBe('error');
      expect(root.find('career-save-message')!.textContent).toBe('Your shotgun choice didn’t save.');

      root.find('career-save-retry')!.click();
      expect(root.dataset.state).toBe('saved');
      expect(store.state.writes).toBe(2);
      const edited = loadCareer();
      expect(edited.hunter.shotgunId).toBe('over-under');
      expect(typeof edited.instanceId).toBe('string');
      expect(edited.hunts).toBe(0);

      const settled = hunt.settleCareer();
      expect(settled?.career.hunts).toBe(1);
      expect(settled?.career.hunter.shotgunId).toBe('over-under');
      expect(hunt.attachTailgatePhoto(thumb)).toBe(true);
      const saved = loadCareer();
      expect(saved.hunts).toBe(1);
      expect(saved.date).toEqual({ season: 1, week: 1 });
      expect(saved.hunter.shotgunId).toBe('over-under');
      expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([1]);
      expect(saved.recentHunts![0].photo).toBe(thumb);
      expect(root.dataset.state).toBe('saved');
      expect(root.find('career-save-message')!.textContent).not.toContain('didn’t save');
      vi.advanceTimersByTime(5000);
    } finally { vi.useRealTimers(); }
  });

  it('round-trips a legacy id-less training career through export/import and completes one new session', () => {
    const base = careerWithDog(2, [journalEntry(2), journalEntry(1)]);
    delete base.instanceId;
    const legacyTraining: Career = {
      ...base,
      kennel: [{ ...base.kennel[0], training: { season: base.date.season, week: base.date.week, skillXp: 0, dogXp: 0, sessions: 0 } }],
    };
    const source = faultStore({ [CAREER_KEY]: JSON.stringify(legacyTraining) });
    const exported = exportSaveResult(source);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.save.version).toBe(1);
    const parsed = parseSave(JSON.stringify(exported.save));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const destination = faultStore({});
    expect(applySaveDetailed(parsed.save, destination).ok).toBe(true);
    const imported = loadCareer(destination);
    expect(imported.instanceId).toBeUndefined();
    expect(imported.kennel[0].training).toMatchObject({ skillXp: 0, dogXp: 0, sessions: 0 });
    expect(imported.kennel[0].training?.sessionIds ?? []).toEqual([]);
    expect(imported.recentHunts!.every(row => row.id === undefined)).toBe(true);
    expect(imported.hunts).toBe(2);

    vi.stubGlobal('localStorage', destination);
    const hunt = trainingHuntOn(imported);
    const award = hunt.settleTraining();
    expect(award?.career.kennel[0].training?.sessionIds).toEqual(['session-edge']);
    const saved = loadCareer(destination);
    expect(typeof saved.instanceId).toBe('string');
    expect(saved.hunts).toBe(2);
    expect(saved.recentHunts!.map(row => row.huntNumber)).toEqual([2, 1]);
    expect(saved.recentHunts!.every(row => row.id === undefined)).toBe(true);
    expect(saved.kennel[0].training?.sessions).toBe(1);
    expect(saved.kennel[0].training?.sessionIds).toEqual(['session-edge']);
  });
});
