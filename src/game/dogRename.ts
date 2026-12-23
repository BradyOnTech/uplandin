import { isRetired, loadCareer, saveCareerResult, type Career, type KennelDog, type StorageLike } from './career';
import { bindReliableJournalDogIds } from './dogRecord';

/** Matches the existing kennel naming limits and form message. */
export const DOG_NAME_MAX_LENGTH = 120;
export const DOG_NAME_MESSAGE = 'Give your dog a name between 1 and 120 characters.';

export interface DogRenameFailure {
  ok: false;
  code: string;
  message: string;
}

export interface DogRenameSuccess {
  ok: true;
  career: Career;
  dog: KennelDog;
  /** False when the trimmed name is already this dog's name. */
  changed: boolean;
}

export type DogRenameResult = DogRenameSuccess | DogRenameFailure;

export type DogRenameSaveResult =
  | { ok: true; changed: boolean; career: Career }
  | { ok: false; code: string; message: string };

const failure = (code: string, message: string): DogRenameFailure => ({ ok: false, code, message });

/** Case/space-insensitive comparison used only to reject confusing duplicates. */
const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

function defaultStorage(): StorageLike | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/**
 * Pure explicit rename transaction. Only the selected dog's name changes
 * (plus optional dogId metadata on old days that were already reliably this
 * dog's, so pre-ID history stays credited). Retired, unknown and duplicate
 * names are refused. Nothing is written here.
 */
export function commitDogRename(career: Career, dogId: string, rawName: string): DogRenameResult {
  const dog = career.kennel.find((candidate) => candidate.id === dogId);
  if (!dog) return failure('unknown-dog', 'Choose a dog from your current kennel.');
  if (isRetired(dog)) return failure('retired-dog', 'Retired dogs stay on the porch, so their names stay with their record.');
  const raw = typeof rawName === 'string' ? rawName : '';
  // Saving an untouched existing name is always a no-op: old/imported names
  // beyond the current entry limit are never truncated, rewritten or rejected
  // by merely confirming the edit form.
  if (raw.length > 0 && raw === dog.name) return { ok: true, career, dog, changed: false };
  const name = raw.trim();
  if (name.length > 0 && name === dog.name) return { ok: true, career, dog, changed: false };
  if (!name || name.length > DOG_NAME_MAX_LENGTH) return failure('invalid-name', DOG_NAME_MESSAGE);
  const key = nameKey(name);
  const duplicate = career.kennel.find((candidate) => candidate.id !== dog.id && nameKey(candidate.name) === key);
  if (duplicate) {
    return failure('duplicate-name', `Another dog in your kennel is already named ${duplicate.name}. Choose a different name.`);
  }
  // Bind reliable old id-less notes before the name changes; the record's
  // alias index uses the dog's current/historical names. Ambiguous or
  // mismatched entries are never touched.
  const prepared = bindReliableJournalDogIds(career, dog.id);
  const renamed: KennelDog = { ...dog, name };
  const next: Career = {
    ...prepared,
    kennel: prepared.kennel.map((candidate) => candidate.id === dog.id ? renamed : candidate),
  };
  return { ok: true, career: next, dog: renamed, changed: true };
}

/**
 * The Career preparation transaction: read the latest save, validate the
 * explicit rename, write once through the verified save pathway and report a
 * player-facing message on failure. The old save stays in place on failure.
 */
export function saveDogRename(dogId: string, rawName: string, storage: StorageLike | null = defaultStorage()): DogRenameSaveResult {
  const current = loadCareer(storage);
  const result = commitDogRename(current, dogId, rawName);
  if (!result.ok) return { ok: false, code: result.code, message: result.message };
  if (!result.changed) return { ok: true, changed: false, career: current };
  const saved = saveCareerResult(result.career, storage);
  if (!saved.ok) {
    const previous = current.kennel.find((dog) => dog.id === dogId)?.name ?? 'your dog';
    const reason = saved.reason === 'unavailable'
      ? 'Site storage is unavailable. Allow site storage, then try again.'
      : saved.reason === 'backup-failed'
        ? 'The unreadable save on this device could not be backed up, so nothing was changed.'
        : saved.reason === 'restore-failed'
          ? 'The previous save could not be restored. Keep this window open and check site storage before trying again.'
          : 'Check site storage, then try again.';
    return { ok: false, code: 'save-failed', message: `That name didn’t save. Your dog is still named ${previous}. ${reason}` };
  }
  return { ok: true, changed: true, career: result.career };
}
