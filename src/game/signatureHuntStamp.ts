import type { StorageLike } from './career';
import {
  SIGNATURE_HUNT_IDS,
  getSignatureHunt,
  scoreSignatureHunt,
  type SignatureHuntId,
  type SignatureHuntScore,
} from './signatureHunt';
import type { HuntState } from './state';

/**
 * Local-profile clean-limit stamps for featured hunt cards. Kept in the
 * browser profile's own key, never in the career, Quick or Training saves.
 * Records are small JSON; all reads sanitise and all writes verify and try to
 * restore the previous value before reporting failure.
 */
export const SIGNATURE_HUNT_STAMP_KEY = 'uplandin.3d.signature-hunt-stamps.v1';

export interface SignatureHuntStamp {
  cardId: SignatureHuntId;
  cleanLimits: number;
  bestSeconds: number;
}

export interface SignatureHuntStampRecord {
  version: 1;
  cards: Partial<Record<SignatureHuntId, { cleanLimits: number; bestSeconds: number }>>;
}

export type SignatureHuntStampSaveFailure = 'unavailable' | 'write-failed' | 'verify-failed' | 'restore-failed';
export type SignatureHuntStampSaveResult =
  | { ok: true }
  | { ok: false; reason: SignatureHuntStampSaveFailure; detail: string };

export interface SignatureHuntSettlement {
  cardId: SignatureHuntId;
  score: SignatureHuntScore;
  stamp: SignatureHuntStamp | null;
  record: SignatureHuntStampRecord;
  /** The displayed stamp is safely in storage (or was read from it). */
  persisted: boolean;
  /** This settlement call performed the verified clean-limit write. */
  savedNow: boolean;
  /** Same completed hunt already settled; no further write happened. */
  repeated: boolean;
  /** Plain explanation when a clean limit could not be stored yet. */
  storageNote: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const validLimits = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const validSeconds = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function emptySignatureHuntStamps(): SignatureHuntStampRecord {
  return { version: 1, cards: {} };
}

/** Keep only known cards with sane counts and times; never throw or carry junk forward. */
export function sanitizeSignatureHuntStamps(value: unknown): SignatureHuntStampRecord {
  const record = emptySignatureHuntStamps();
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.cards)) return record;
  for (const id of SIGNATURE_HUNT_IDS) {
    const entry = value.cards[id];
    if (isRecord(entry) && validLimits(entry.cleanLimits) && validSeconds(entry.bestSeconds)) {
      record.cards[id] = { cleanLimits: entry.cleanLimits, bestSeconds: Math.round(entry.bestSeconds) };
    }
  }
  return record;
}

export function readSignatureHuntStamps(storage: StorageLike | null): SignatureHuntStampRecord {
  if (!storage) return emptySignatureHuntStamps();
  try {
    const raw = storage.getItem(SIGNATURE_HUNT_STAMP_KEY);
    return raw ? sanitizeSignatureHuntStamps(JSON.parse(raw) as unknown) : emptySignatureHuntStamps();
  } catch {
    return emptySignatureHuntStamps();
  }
}

export function signatureHuntStamp(record: SignatureHuntStampRecord, cardId: string | null | undefined): SignatureHuntStamp | null {
  if (!cardId || !(SIGNATURE_HUNT_IDS as readonly string[]).includes(cardId) || !getSignatureHunt(cardId)) return null;
  const entry = record.cards[cardId as SignatureHuntId];
  return entry ? { cardId: cardId as SignatureHuntId, cleanLimits: entry.cleanLimits, bestSeconds: entry.bestSeconds } : null;
}

/** Add one clean run to a record; the fastest clean limit remains the best. */
export function awardCleanSignatureHunt(record: SignatureHuntStampRecord, cardId: SignatureHuntId, seconds: number) {
  const current = record.cards[cardId];
  const cleanLimits = (current?.cleanLimits ?? 0) + 1;
  const runSeconds = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const bestSeconds = current ? Math.min(current.bestSeconds, runSeconds) : runSeconds;
  const next: SignatureHuntStampRecord = { version: 1, cards: { ...record.cards, [cardId]: { cleanLimits, bestSeconds } } };
  return {
    record: next,
    stamp: { cardId, cleanLimits, bestSeconds } satisfies SignatureHuntStamp,
    first: !current,
    improved: !current || runSeconds < current.bestSeconds,
  };
}

function restoreStamp(storage: StorageLike, previous: string | null): boolean {
  try {
    if (previous === null) {
      if (typeof storage.removeItem !== 'function') return storage.getItem(SIGNATURE_HUNT_STAMP_KEY) === null;
      storage.removeItem(SIGNATURE_HUNT_STAMP_KEY);
    } else storage.setItem(SIGNATURE_HUNT_STAMP_KEY, previous);
    return storage.getItem(SIGNATURE_HUNT_STAMP_KEY) === previous;
  } catch {
    return false;
  }
}

/** Verified write with rollback. Never throws; `ok` means readback matched exactly. */
export function saveSignatureHuntStamps(storage: StorageLike | null, record: SignatureHuntStampRecord): SignatureHuntStampSaveResult {
  if (!storage) return { ok: false, reason: 'unavailable', detail: 'Browser storage is unavailable.' };
  const raw = JSON.stringify(sanitizeSignatureHuntStamps(record));
  let previous: string | null = null;
  let readable = true;
  try { previous = storage.getItem(SIGNATURE_HUNT_STAMP_KEY); } catch { readable = false; }
  try {
    storage.setItem(SIGNATURE_HUNT_STAMP_KEY, raw);
  } catch (error) {
    const intact = readable && (() => { try { return storage.getItem(SIGNATURE_HUNT_STAMP_KEY) === previous; } catch { return false; } })();
    if (!intact && readable && !restoreStamp(storage, previous)) {
      return { ok: false, reason: 'restore-failed', detail: `Could not keep the stamp or restore the previous one: ${String(error)}` };
    }
    return { ok: false, reason: 'write-failed', detail: String(error) };
  }
  let verified = false;
  try { verified = storage.getItem(SIGNATURE_HUNT_STAMP_KEY) === raw; } catch { /* verified below */ }
  if (!verified) {
    const restored = readable ? restoreStamp(storage, previous) : false;
    return {
      ok: false, reason: restored ? 'verify-failed' : 'restore-failed',
      detail: restored ? 'The browser did not keep the stamp as it was written.' : 'The browser did not keep the stamp and the previous value could not be restored.',
    };
  }
  return { ok: true };
}

export function formatSignatureHuntStampTime(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Outcomes for clean hunt objects already settled in this page session. */
const settlements = new WeakMap<HuntState, SignatureHuntSettlement>();

function unsavedNote(reason?: SignatureHuntStampSaveFailure): string {
  if (reason === 'unavailable') return 'Clean limit earned. This browser is not keeping stamps right now, so it is kept for this visit only.';
  return 'Clean limit earned. The stamp could not be saved to this browser, so it is kept for this visit only.';
}

/**
 * Score and (only for a settled, honestly clean card) persist one stamp.
 * The authoritative HuntState object is the one-shot guard: repeated renders
 * or calls for the same completed hunt return the first outcome without
 * another write. A denied storage write leaves the clean stamp visible with a
 * note; `retrySignatureHuntStamp` can save that same pending record later.
 */
export function settleSignatureHuntCard(
  cardId: string | null | undefined,
  hunt: HuntState,
  seconds: number,
  storage: StorageLike | null,
): SignatureHuntSettlement | null {
  const score = scoreSignatureHunt(cardId, hunt);
  if (!score) return null;
  if (score.clean) {
    const previous = settlements.get(hunt);
    if (previous) return { ...previous, savedNow: false, repeated: true };
    const base = readSignatureHuntStamps(storage);
    const award = awardCleanSignatureHunt(base, score.cardId, seconds);
    const saved = saveSignatureHuntStamps(storage, award.record);
    const settlement: SignatureHuntSettlement = saved.ok
      ? {
          cardId: score.cardId, score, stamp: award.stamp, record: award.record,
          persisted: true, savedNow: true, repeated: false, storageNote: null,
        }
      : {
          cardId: score.cardId, score, stamp: award.stamp, record: award.record,
          persisted: false, savedNow: false, repeated: false, storageNote: unsavedNote(saved.reason),
        };
    settlements.set(hunt, settlement);
    return settlement;
  }
  const record = readSignatureHuntStamps(storage);
  const stamp = signatureHuntStamp(record, score.cardId);
  return {
    cardId: score.cardId, score, stamp, record,
    persisted: stamp !== null, savedNow: false, repeated: false, storageNote: null,
  };
}

/** User-requested retry for the same clean hunt; never increments the stamp again. */
export function retrySignatureHuntStamp(hunt: HuntState, storage: StorageLike | null): SignatureHuntSettlement | null {
  const previous = settlements.get(hunt);
  if (!previous || !previous.score.clean) return null;
  if (previous.persisted) return { ...previous, savedNow: false, repeated: true };
  const pending = signatureHuntStamp(previous.record, previous.cardId);
  if (!pending) return null;
  // Storage may have been readable only now (permission restored) or may hold
  // a newer record from elsewhere. Keep the further clean count and the faster
  // time instead of overwriting it with the copy that was pending.
  const current = readSignatureHuntStamps(storage);
  const existing = signatureHuntStamp(current, previous.cardId);
  const stamp: SignatureHuntStamp = existing
    ? {
        cardId: previous.cardId,
        cleanLimits: Math.max(existing.cleanLimits, pending.cleanLimits),
        bestSeconds: Math.min(existing.bestSeconds, pending.bestSeconds),
      }
    : pending;
  const record: SignatureHuntStampRecord = {
    version: 1,
    cards: {
      ...previous.record.cards,
      ...current.cards,
      [previous.cardId]: { cleanLimits: stamp.cleanLimits, bestSeconds: stamp.bestSeconds },
    },
  };
  const alreadyStored = existing !== null && existing.cleanLimits === stamp.cleanLimits && existing.bestSeconds === stamp.bestSeconds;
  const saved = alreadyStored ? { ok: true as const } : saveSignatureHuntStamps(storage, record);
  const next: SignatureHuntSettlement = saved.ok
    ? { ...previous, record, stamp, persisted: true, savedNow: !alreadyStored, repeated: false, storageNote: null }
    : { ...previous, record, stamp, persisted: false, savedNow: false, repeated: false, storageNote: 'Still not saved. Allow site storage for this page, then try again.' };
  settlements.set(hunt, next);
  return next;
}
