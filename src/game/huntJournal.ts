import { AREAS } from './areas';
import { BREEDS } from './breeds';
import type { Career } from './career';
import { dateLabel, type SeasonDate } from './season';

/** A settled hunt's actual result; older totals are never expanded into entries. */
export interface CareerJournalEntry {
  huntNumber: number;
  /** Random local settlement identity for NEW entries; absent on legacy saves. */
  id?: string;
  areaId: string;
  /** The calendar at the hunt, before home/travel weeks are charged. */
  date: SeasonDate;
  retrieved: number;
  downed: number;
  escaped: number;
  pointFlushes: number;
  doubles: number;
  henDowns: number;
  hunterXp: number;
  /** Names/breeds at the time; later kennel changes do not rewrite history.
   * New career entries also keep each kennel dog's stable id for attribution
   * through renames; older entries simply omit it. */
  dogs: { name: string; breedId: string; dogId?: string; note?: string; milestone?: DogMilestone }[];
  /** Downed birds never recovered, and unsafe shots. Absent on older entries. */
  lost?: number;
  unsafe?: number;
  /** Birds downed past the daily limit. */
  overLimit?: number;
  /** Limits filled that day, by label ("roosters"). */
  limits?: string[];
  /** A small print of the tailgate photo, as a data URL. */
  photo?: string;
  /** The day's field-note story in plain text; absent on older entries. */
  story?: string;
  /** The concrete next thing to try after this hunt; optional. */
  next?: string;
}

/** A moment in a dog's life worth its own line in the journal. */
export type DogMilestone = 'first-point' | 'last-hunt';
const MILESTONES: Readonly<Record<DogMilestone, string>> = { 'first-point': 'first point', 'last-hunt': 'last hunt' };

export const HUNT_JOURNAL_LIMIT = 30;
/** The newest entries keep their tailgate prints; older ones keep the record. */
export const JOURNAL_PHOTOS_KEPT = 12;
/** A print is a small image: anything larger is not one of ours. */
const PHOTO_MAX_CHARS = 60_000;
const photo = (value: unknown): value is string => typeof value === 'string' && value.length <= PHOTO_MAX_CHARS
  && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
const COUNTS = ['retrieved', 'downed', 'escaped', 'pointFlushes', 'doubles', 'henDowns', 'hunterXp'] as const;
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 120;
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,80}$/.test(value);
/** Kennel ids use the same broad rule as old save validation (`typeof === 'string'`). */
export function isKennelDogId(value: unknown): value is string {
  return typeof value === 'string';
}
const STORY_MAX_CHARS = 600;
const NEXT_MAX_CHARS = 320;
const noteText = (value: unknown, max: number): value is string => typeof value === 'string'
  && value.trim().length > 0 && value.length <= max && !/[\r\n]/.test(value);

function readEntry(value: unknown): CareerJournalEntry | null {
  if (!record(value) || !count(value.huntNumber) || value.huntNumber < 1 || !text(value.areaId)
    || !record(value.date) || !count(value.date.season) || value.date.season < 1 || !count(value.date.week)
    || !COUNTS.every((key) => count(value[key])) || !Array.isArray(value.dogs) || value.dogs.length > 2) return null;
  const dogs: CareerJournalEntry['dogs'] = [];
  for (const dog of value.dogs) {
    if (!record(dog) || !text(dog.name) || !text(dog.breedId)) return null;
    // A present but malformed id invalidates this historical entry rather than
    // silently becoming an id-less note that could be credited by name.
    if (dog.dogId !== undefined && !isKennelDogId(dog.dogId)) return null;
    dogs.push({ name: dog.name, breedId: dog.breedId, ...(isKennelDogId(dog.dogId) ? { dogId: dog.dogId } : {}),
      ...(text(dog.note) ? { note: dog.note } : {}),
      ...(typeof dog.milestone === 'string' && dog.milestone in MILESTONES ? { milestone: dog.milestone as DogMilestone } : {}) });
  }
  return {
    huntNumber: value.huntNumber,
    ...(validId(value.id) ? { id: value.id } : {}),
    areaId: value.areaId,
    date: { season: value.date.season, week: value.date.week },
    retrieved: value.retrieved as number,
    downed: value.downed as number,
    escaped: value.escaped as number,
    pointFlushes: value.pointFlushes as number,
    doubles: value.doubles as number,
    henDowns: value.henDowns as number,
    hunterXp: value.hunterXp as number,
    dogs,
    ...(count(value.lost) && value.lost > 0 ? { lost: value.lost } : {}),
    ...(count(value.unsafe) && value.unsafe > 0 ? { unsafe: value.unsafe } : {}),
    ...(count(value.overLimit) && value.overLimit > 0 ? { overLimit: value.overLimit } : {}),
    ...(Array.isArray(value.limits) && value.limits.length && value.limits.length <= 4 && value.limits.every(text)
      ? { limits: value.limits as string[] } : {}),
    ...(photo(value.photo) ? { photo: value.photo } : {}),
    ...(noteText(value.story, STORY_MAX_CHARS) ? { story: value.story } : {}),
    ...(noteText(value.next, NEXT_MAX_CHARS) ? { next: value.next } : {}),
  };
}

/** Optional history corruption must never invalidate a player's saved career. */
export function sanitizeHuntJournal(value: unknown): CareerJournalEntry[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<number>(), seenIds = new Set<string>();
  return value.map(readEntry).filter((entry): entry is CareerJournalEntry => entry !== null)
    .sort((a, b) => b.huntNumber - a.huntNumber)
    .filter((entry) => {
      if (seen.has(entry.huntNumber)) return false;
      seen.add(entry.huntNumber);
      return true;
    }).slice(0, HUNT_JOURNAL_LIMIT)
    .map((entry) => {
      // Duplicate ids in hand-edited/corrupt history are dropped, never the hunt.
      if (!entry.id) return entry;
      if (seenIds.has(entry.id)) { const { id: _id, ...withoutId } = entry; return withoutId; }
      seenIds.add(entry.id);
      return entry;
    })
    .map((entry, index) => {
      if (index < JOURNAL_PHOTOS_KEPT || !entry.photo) return entry;
      const { photo: _print, ...kept } = entry;
      return kept;
    });
}

/** Keep the tailgate print with its hunt's entry. Pure; an unknown hunt or a bad print leaves the career as-is. */
export function attachHuntPhoto<T extends Pick<Career, 'recentHunts'>>(career: T, huntNumber: number, print: string): T {
  if (!photo(print) || !career.recentHunts?.some((entry) => entry.huntNumber === huntNumber)) return career;
  return { ...career, recentHunts: sanitizeHuntJournal(career.recentHunts.map((entry) => entry.huntNumber === huntNumber ? { ...entry, photo: print } : entry)) };
}

/** Newest first, detached from the save so displaying a journal cannot edit it. */
export function readHuntJournal(career: Pick<Career, 'recentHunts'>): CareerJournalEntry[] {
  return sanitizeHuntJournal(career.recentHunts);
}

/** Plain display text, never HTML. Unknown legacy IDs must not name another area. */
export function formatHuntJournalEntry(entry: CareerJournalEntry): {
  areaName: string; dateLabel: string; dogsLabel: string; resultLabel: string; bagLabel: string;
  story: string; next: string;
} {
  const safe = readEntry(entry);
  if (!safe) return { areaName: 'Hunt unavailable', dateLabel: 'Date unavailable', dogsLabel: '', resultLabel: 'Record unavailable', bagLabel: '', story: '', next: '' };
  return {
    areaName: AREAS.find((area) => area.id === safe.areaId)?.name ?? 'Unlisted hunting ground',
    dateLabel: dateLabel(safe.date),
    story: safe.story ?? '',
    next: safe.next ?? '',
    dogsLabel: safe.dogs.map((dog) => {
      const breed = BREEDS.find((candidate) => candidate.id === dog.breedId);
      const named = breed ? `${dog.name} (${breed.name})` : dog.name;
      const label = dog.milestone ? `${named}, ${MILESTONES[dog.milestone]}` : named;
      return dog.note ? `${label}: ${dog.note}` : label;
    }).join(' · '),
    resultLabel: `${safe.retrieved} retrieved · ${safe.downed} down · ${safe.escaped} escaped`
      + (safe.lost ? ` · ${safe.lost} lost` : '') + (safe.unsafe ? ` · ${safe.unsafe} unsafe shot${safe.unsafe === 1 ? '' : 's'}` : '')
      + (safe.overLimit ? ` · ${safe.overLimit} over the limit` : ''),
    bagLabel: safe.limits?.length ? `Limit of ${safe.limits.join(' and ')}` : '',
  };
}
