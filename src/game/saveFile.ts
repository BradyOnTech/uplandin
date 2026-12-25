import { CAREER_KEY, protectCorruptCareerRaw, readCareer, readCareerState, type Career, type StorageLike } from './career';
import { BREEDS } from './breeds';
import { AUDIO_MIX_KEY, normalizeAudioMixSetting } from './audioMix';
import { CAMERA_COMFORT_KEYS, normalizeCameraComfortSetting } from './cameraComfort';
import { HAWK_KEY, normalizeHawkSetting } from './hawkSeason';
import { SIGNATURE_HUNT_IDS } from './signatureHunt';
import {
  SIGNATURE_HUNT_STAMP_KEY,
  emptySignatureHuntStamps,
  sanitizeSignatureHuntStamps,
  type SignatureHuntStampRecord,
} from './signatureHuntStamp';

/**
 * Save export and import: the career (kennel, journal, season, hunter), the
 * player's settings and optional local-profile featured hunt stamps in one
 * JSON file, to keep a copy or carry a hunting life to another browser or
 * device. The career is read back through the same migration as a load; a
 * file that isn't a sound Uplandin save is refused whole, never half applied.
 */
export const SAVE_APP = 'uplandin';
export const SAVE_VERSION = 1;
/** A save with a full journal of prints is about 150 KB; anything far past that is not one. */
export const SAVE_MAX_BYTES = 4_000_000;

/** Settings that travel with a save. Drafts and install caches stay with the device. */
export const SAVE_SETTING_KEYS: readonly string[] = [
  'uplandin.quick.v1', 'uplandin.gameplay-mode.v1', 'uplandin.3d.hunt-challenge.v1', 'uplandin.3d.assists.v1',
  'uplandin.3d.shot-assistance.v1', 'uplandin.3d.controls', 'uplandin.3d.sight', 'uplandin.3d.touch.look',
  'uplandin.3d.touch.swing', 'uplandin.3d.quality', 'uplandin.3d.sound', 'uplandin.3d.mix.v1', 'uplandin.3d.dogstyle', 'uplandin.3d.field-guide.v1',
  HAWK_KEY, ...CAMERA_COMFORT_KEYS,
];
const SETTING_MAX_CHARS = 16_000;
/** Stamps are a tiny canonical record; anything larger is not one. */
const STAMP_MAX_CHARS = 4096;
/** Transfer bounds; real clean-limit records stay far below both. */
const STAMP_MAX_CLEAN_LIMITS = 1_000_000;
const STAMP_MAX_BEST_SECONDS = 31_536_000;

/** Optional local-profile data, separate from the career and Quick/settings. */
export interface SaveProfile {
  /** Clean-limit stamps for optional featured hunt cards. */
  signatureHuntStamps?: SignatureHuntStampRecord;
}

export interface SaveFile {
  app: typeof SAVE_APP;
  version: typeof SAVE_VERSION;
  exportedAt: string;
  career: Career;
  settings: Record<string, string>;
  profile?: SaveProfile;
}

export type SaveRead = { ok: true; save: SaveFile } | { ok: false; message: string };

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const whole = (value: unknown, min = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min;

function validatedSetting(key: string, value: string): string | null {
  if (value.length > SETTING_MAX_CHARS) return null;
  if (key === HAWK_KEY) return normalizeHawkSetting(value);
  if (key === AUDIO_MIX_KEY) return normalizeAudioMixSetting(value);
  if (CAMERA_COMFORT_KEYS.includes(key)) return normalizeCameraComfortSetting(key, value);
  return value;
}

function collectSettings(storage: StorageLike): Record<string, string> {
  const settings: Record<string, string> = {};
  for (const key of SAVE_SETTING_KEYS) {
    const value = storage.getItem(key);
    if (value !== null) {
      const valid = validatedSetting(key, value);
      if (valid !== null) settings[key] = valid;
    }
  }
  return settings;
}

/** Canonical, bounded stamp record; null when absent, malformed, oversized or unknown. */
function canonicalStampRecord(value: unknown): SignatureHuntStampRecord | null {
  try {
    if (!record(value) || value.version !== 1 || !record(value.cards)) return null;
    if (JSON.stringify(value).length > STAMP_MAX_CHARS) return null;
    const sanitized = sanitizeSignatureHuntStamps(value);
    const cards: SignatureHuntStampRecord['cards'] = {};
    let count = 0;
    for (const id of SIGNATURE_HUNT_IDS) {
      const entry = sanitized.cards[id];
      if (!entry || entry.cleanLimits > STAMP_MAX_CLEAN_LIMITS || entry.bestSeconds > STAMP_MAX_BEST_SECONDS) continue;
      cards[id] = { cleanLimits: entry.cleanLimits, bestSeconds: entry.bestSeconds };
      count++;
    }
    return count > 0 ? { version: 1, cards } : null;
  } catch {
    return null;
  }
}

function parseStampRecord(raw: string | null): SignatureHuntStampRecord | null {
  if (raw === null || raw.length > STAMP_MAX_CHARS) return null;
  try { return canonicalStampRecord(JSON.parse(raw)); } catch { return null; }
}

/** Max valid clean-limit count, min valid best time; never sums or duplicates. */
function mergeSignatureHuntStamps(local: SignatureHuntStampRecord, incoming: SignatureHuntStampRecord): SignatureHuntStampRecord {
  const cards: SignatureHuntStampRecord['cards'] = {};
  for (const id of SIGNATURE_HUNT_IDS) {
    const a = local.cards[id], b = incoming.cards[id];
    if (!a && !b) continue;
    if (!a) cards[id] = { cleanLimits: b!.cleanLimits, bestSeconds: b!.bestSeconds };
    else if (!b) cards[id] = { cleanLimits: a.cleanLimits, bestSeconds: a.bestSeconds };
    else cards[id] = {
      cleanLimits: Math.max(a.cleanLimits, b.cleanLimits),
      bestSeconds: Math.min(a.bestSeconds, b.bestSeconds),
    };
  }
  return { version: 1, cards };
}

function validatedProfile(value: unknown): SaveProfile | null {
  try {
    if (!record(value)) return null;
    const signatureHuntStamps = canonicalStampRecord(value.signatureHuntStamps);
    return signatureHuntStamps ? { signatureHuntStamps } : null;
  } catch {
    return null;
  }
}

function collectProfile(storage: StorageLike): SaveProfile | undefined {
  const signatureHuntStamps = parseStampRecord(storage.getItem(SIGNATURE_HUNT_STAMP_KEY));
  return signatureHuntStamps ? { signatureHuntStamps } : undefined;
}

/** A save file carrying this exact career (used for an unsaved copy during recovery). */
export function buildSaveForCareer(career: Career, storage: StorageLike | null = null, now = new Date()): SaveFile {
  let settings: Record<string, string> = {};
  if (storage) {
    try { settings = collectSettings(storage); } catch { /* the career copy still stands */ }
  }
  return { app: SAVE_APP, version: SAVE_VERSION, exportedAt: now.toISOString(), career, settings };
}

export type SaveExportResult =
  | { ok: true; save: SaveFile }
  | { ok: false; status: 'corrupt' | 'unavailable'; message: string };

/** The career on this device and the settings worth keeping. Unreadable or
 * unavailable data is refused, never replaced by an empty career in the file. */
export function exportSaveResult(storage: StorageLike, now = new Date()): SaveExportResult {
  const state = readCareerState(storage);
  if (state.status === 'corrupt') return {
    ok: false, status: 'corrupt',
    message: 'The career saved in this browser can’t be read, so it wasn’t exported as a blank save. It has been left untouched.',
  };
  if (state.status === 'unavailable') return {
    ok: false, status: 'unavailable',
    message: 'This browser isn’t letting the game read its save right now, so there is nothing to export.',
  };
  let settings: Record<string, string>;
  let profile: SaveProfile | undefined;
  try {
    settings = collectSettings(storage);
    profile = collectProfile(storage);
  } catch {
    return { ok: false, status: 'unavailable', message: 'This browser isn’t letting the game read its save data right now, so there is nothing to export.' };
  }
  return {
    ok: true,
    save: { app: SAVE_APP, version: SAVE_VERSION, exportedAt: now.toISOString(), career: state.career, settings, ...(profile ? { profile } : {}) },
  };
}

/** Legacy throwing form. Valid careers and a genuinely empty device export as
 * before; corrupt or unavailable storage throws instead of writing a blank save. */
export function exportSave(storage: StorageLike, now = new Date()): SaveFile {
  const result = exportSaveResult(storage, now);
  if (!result.ok) throw new Error(result.message);
  return result.save;
}

/** "uplandin-save-2026-10-02.json" */
export function saveFileName(now = new Date()): string {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return `uplandin-save-${day}.json`;
}

/** Raw damaged-data copies are plain text, never named like an importable save. */
export const RAW_RECOVERY_FILE_PREFIX = 'uplandin-recovery-raw-';
export const RAW_RECOVERY_FILE_EXTENSION = '.txt';

/** "uplandin-recovery-raw-2026-12-20-154501.txt" */
export function rawRecoveryFileName(now = new Date(), tag = ''): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const time = `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const clean = tag.replace(/[^a-z0-9-]/gi, '').replace(/^-+|-+$/g, '').slice(0, 20);
  return `${RAW_RECOVERY_FILE_PREFIX}${day}-${time}${clean ? `-${clean}` : ''}${RAW_RECOVERY_FILE_EXTENSION}`;
}

export function isRawRecoveryFileName(name: string): boolean {
  const base = (name.split(/[\\/]/).pop() ?? '').toLowerCase();
  return base.startsWith(RAW_RECOVERY_FILE_PREFIX) && base.endsWith(RAW_RECOVERY_FILE_EXTENSION);
}

function rawCareerShape(value: unknown): boolean {
  return record(value) && value.app === undefined && (value.version === 2 || typeof value.hunts === 'number');
}

/** Whether text looks like the original stored career rather than a normal save wrapper. */
export function isRawRecoveryText(text: string): boolean {
  try { return rawCareerShape(JSON.parse(text)); } catch { return false; }
}

export const RAW_RECOVERY_IMPORT_REFUSAL = 'That’s a raw recovery backup, not a normal Uplandin save. It’s kept for repair only and can’t be imported. Nothing was changed.';

/** The kennel, calendar and hunter a game can stand on, after migration. */
function soundCareer(career: Career): boolean {
  const breeds = new Set(BREEDS.map((breed) => breed.id));
  return whole(career.hunts) && whole(career.downed) && whole(career.escaped)
    && record(career.date) && whole(career.date.season, 1) && whole(career.date.week)
    && record(career.hunter) && whole(career.hunter.level, 1) && whole(career.hunter.xp) && typeof career.hunter.shotgunId === 'string'
    && Array.isArray(career.regionsUnlocked) && career.regionsUnlocked.every((id) => typeof id === 'string')
    && record(career.areas)
    && Array.isArray(career.kennel) && career.kennel.length <= 24 && new Set(career.kennel.map((dog) => dog.id)).size === career.kennel.length
    && career.kennel.every((dog) => record(dog) && typeof dog.id === 'string' && typeof dog.name === 'string' && dog.name.length > 0
      && dog.name.length <= 120 && breeds.has(dog.breedId) && whole(dog.level, 1) && whole(dog.xp) && whole(dog.bornSeason, 1))
    && (career.activeDogId === null || career.kennel.some((dog) => dog.id === career.activeDogId))
    && (career.braceDogId === null || career.kennel.some((dog) => dog.id === career.braceDogId));
}

/** Read a save file's text. Pure; nothing is written. */
export function parseSave(text: string): SaveRead {
  if (text.length > SAVE_MAX_BYTES) return { ok: false, message: 'That file is too large to be an Uplandin save.' };
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { ok: false, message: 'That file isn’t an Uplandin save.' }; }
  if (rawCareerShape(parsed)) return { ok: false, message: RAW_RECOVERY_IMPORT_REFUSAL };
  if (!record(parsed) || parsed.app !== SAVE_APP) return { ok: false, message: 'That file isn’t an Uplandin save.' };
  if (parsed.version !== SAVE_VERSION) return { ok: false, message: 'That save comes from a newer version of Uplandin. Update the game, then import it.' };
  const career = readCareer(parsed.career);
  if (!career || !soundCareer(career)) return { ok: false, message: 'That save is damaged, so it was left alone.' };
  const settings: Record<string, string> = {};
  if (record(parsed.settings)) {
    for (const key of SAVE_SETTING_KEYS) {
      const value = parsed.settings[key];
      if (typeof value === 'string') {
        const valid = validatedSetting(key, value);
        if (valid !== null) settings[key] = valid;
      }
    }
  }
  const profile = validatedProfile(parsed.profile);
  const exportedAt = typeof parsed.exportedAt === 'string' && !Number.isNaN(Date.parse(parsed.exportedAt)) ? parsed.exportedAt : '';
  return { ok: true, save: { app: SAVE_APP, version: SAVE_VERSION, exportedAt, career, settings, ...(profile ? { profile } : {}) } };
}

export type SaveApplyFailure = 'unavailable' | 'backup-failed' | 'write-failed' | 'verify-failed';
export interface SaveApplyResult {
  ok: boolean;
  /** True when no key changed, or every touched key was confirmed restored. */
  restored: boolean;
  touched: readonly string[];
  failedKey?: string;
  reason?: SaveApplyFailure;
  recoveryKey?: string;
  message: string;
}

export function describeSaveApplyFailure(result: SaveApplyResult): string {
  return result.message;
}

const STORAGE_PROBE_KEY = 'uplandin.storage.probe.v1';
function probeStorage(storage: StorageLike): boolean {
  // Lightweight stores without removeItem cannot clean a probe; their real
  // writes are still verified and rolled back below.
  if (typeof storage.removeItem !== 'function') return true;
  try {
    const previous = storage.getItem(STORAGE_PROBE_KEY);
    storage.setItem(STORAGE_PROBE_KEY, 'ok');
    if (storage.getItem(STORAGE_PROBE_KEY) !== 'ok') return false;
    if (previous === null) storage.removeItem(STORAGE_PROBE_KEY);
    else storage.setItem(STORAGE_PROBE_KEY, previous);
    return true;
  } catch {
    return false;
  }
}

function restoreStoredValue(storage: StorageLike, key: string, previous: string | null): boolean {
  try {
    if (previous === null) {
      if (typeof storage.removeItem === 'function') storage.removeItem(key);
      else return storage.getItem(key) === null;
    } else storage.setItem(key, previous);
    return storage.getItem(key) === previous;
  } catch {
    return false;
  }
}

/**
 * Put a read save on this device as one recoverable transaction: settings
 * first, optional profile stamps merged next, the career last. Every write is
 * read back; a failure restores every touched key and reports truthfully
 * whether that restoration succeeded.
 */
export function applySaveDetailed(save: SaveFile, storage: StorageLike): SaveApplyResult {
  const fail = (reason: SaveApplyFailure, message: string, extra: Partial<SaveApplyResult> = {}): SaveApplyResult => ({
    ok: false, restored: true, touched: [], reason, message, ...extra,
  });
  if (!storage || !probeStorage(storage)) return fail('unavailable', 'This browser isn’t keeping saves right now. Nothing was changed.');

  const state = readCareerState(storage);
  if (state.status === 'unavailable') return fail('unavailable', 'This browser isn’t letting the game read its saved career. Nothing was changed.');
  let recoveryKey: string | undefined;
  if (state.status === 'corrupt' && state.raw !== null) {
    const backup = protectCorruptCareerRaw(storage, state.raw);
    if (!backup.ok) return fail('backup-failed', 'The unreadable career here couldn’t be copied aside, so the import left everything untouched.');
    recoveryKey = backup.key ?? undefined;
  }

  let incomingStamps: SignatureHuntStampRecord | null = null;
  try {
    incomingStamps = save.profile ? canonicalStampRecord(save.profile.signatureHuntStamps) : null;
  } catch {
    incomingStamps = null;
  }
  let localStampRaw: string | null = null;
  if (incomingStamps) {
    try { localStampRaw = storage.getItem(SIGNATURE_HUNT_STAMP_KEY); }
    catch {
      return fail('unavailable', 'This browser isn’t letting the game read its saved profile. Nothing was changed.', { recoveryKey });
    }
  }

  let entries: [string, string][];
  try {
    const settings = Object.entries(save.settings).flatMap(([key, value]) => {
      if (!SAVE_SETTING_KEYS.includes(key) || typeof value !== 'string') return [];
      const valid = validatedSetting(key, value);
      return valid === null ? [] : [[key, valid] as [string, string]];
    });
    const stamps: [string, string][] = [];
    if (incomingStamps) {
      const local = parseStampRecord(localStampRaw) ?? emptySignatureHuntStamps();
      const merged = mergeSignatureHuntStamps(local, incomingStamps);
      const value = JSON.stringify(merged);
      if (localStampRaw !== value) stamps.push([SIGNATURE_HUNT_STAMP_KEY, value]);
    }
    entries = [...settings, ...stamps, [CAREER_KEY, JSON.stringify(save.career)]];
  } catch {
    return fail('write-failed', 'That save couldn’t be prepared for storage. Nothing was changed.', { recoveryKey });
  }

  const previous = new Map<string, string | null>();
  try {
    for (const [key] of entries) previous.set(key, storage.getItem(key));
  } catch {
    return fail('unavailable', 'This browser isn’t letting the game read its saved settings. Nothing was changed.', { recoveryKey });
  }

  const attempted: string[] = [];
  let failedKey: string | undefined;
  let reason: SaveApplyFailure = 'write-failed';
  try {
    for (const [key, value] of entries) {
      attempted.push(key);
      storage.setItem(key, value);
      if (storage.getItem(key) !== value) { failedKey = key; reason = 'verify-failed'; break; }
    }
  } catch {
    failedKey = attempted[attempted.length - 1];
    reason = 'write-failed';
  }

  const touched = attempted.slice();
  if (failedKey === undefined) return { ok: true, restored: true, touched, recoveryKey, message: 'Save imported.' };

  let restored = true;
  for (let i = attempted.length - 1; i >= 0; i--) {
    const key = attempted[i];
    if (!restoreStoredValue(storage, key, previous.get(key) ?? null)) restored = false;
  }
  const message = restored
    ? reason === 'verify-failed'
      ? 'The browser didn’t keep the imported save as written. Nothing was changed.'
      : 'This browser wouldn’t store the imported save. Nothing was changed.'
    : 'The import stopped partway and this browser wouldn’t undo every change. Your previous save may be incomplete; keep this window open and save a copy before reloading.';
  return { ok: false, restored, touched, failedKey, reason, recoveryKey, message };
}

/** Backwards-compatible boolean form: true only when the whole import stuck. */
export function applySave(save: SaveFile, storage: StorageLike): boolean {
  return applySaveDetailed(save, storage).ok;
}

/** "Season 4 · 51 hunts · Belle, Scout" for the import confirmation. */
export function describeCareer(career: Career): string {
  const dogs = career.kennel.filter((dog) => dog.retiredSeason === undefined).map((dog) => dog.name);
  if (career.hunts === 0 && dogs.length === 0) return 'No career yet';
  return [`Season ${career.date.season}`, `${career.hunts} hunt${career.hunts === 1 ? '' : 's'}`, ...(dogs.length ? [dogs.slice(0, 3).join(', ') + (dogs.length > 3 ? '…' : '')] : [])].join(' · ');
}
