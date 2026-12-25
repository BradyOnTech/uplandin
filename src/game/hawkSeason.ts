import type { StorageLike } from './career';
import { GOSHAWK, type HawkAbility } from './falconry';
import type { Month } from './season';
import { getSpecies } from './species';

/**
 * One goshawk's life with the handler, kept apart from the career save. It
 * grows in two ways, and both only change how it flies: never a die, never
 * the birds. Flying makes it fit (a longer sprint), and that is lost again in
 * the moult. Meeting a kind of bird teaches it that bird (it answers a break
 * sooner and turns harder in the last yards), and that it keeps.
 */
export const HAWK_KEY = 'uplandin.hawk.v1';
export const OUTINGS_PER_SEASON = 12;
export const DEFAULT_HAWK_NAME = 'Sable';
export const HAWK_NAME_MAX = 24;
const MONTHS_FLOWN: readonly Month[] = ['October', 'November', 'December', 'January'];
const SEASONS_KEPT = 12, COUNT_MAX = 1_000_000, RECORD_MAX_CHARS = 8000;

export interface QuarryTally { flights: number; catches: number }
export interface HawkSeasonTally extends QuarryTally { year: number; outings: number }
export interface HawkRecord {
  version: 1;
  name: string;
  /** This season; `year` counts from 1. */
  season: HawkSeasonTally;
  /** Seasons flown before this one, oldest first. */
  past: HawkSeasonTally[];
  /** By species, over its whole life. */
  quarry: Record<string, QuarryTally>;
}

export function newHawk(name = DEFAULT_HAWK_NAME): HawkRecord {
  return { version: 1, name, season: { year: 1, outings: 0, flights: 0, catches: 0 }, past: [], quarry: {} };
}

export function hawkName(value: unknown): string {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, HAWK_NAME_MAX).trim() : '';
  return name || DEFAULT_HAWK_NAME;
}

/* ------------------------------------------------------------------ growth */

const known = (record: HawkRecord, speciesId: string): QuarryTally => record.quarry[speciesId] ?? { flights: 0, catches: 0 };
const lesson = (tally: QuarryTally): number => 1 - Math.exp(-(tally.catches + (tally.flights - tally.catches) * .3) / 5);

/** How fit it is, 0 fresh from the moult to 1 in hard condition. */
export function hawkFitness(record: HawkRecord): number { return 1 - Math.exp(-record.season.flights / 11); }

/** How well it knows one kind of bird, 0 to 1. Other quarry teaches it a little. */
export function hawkCraft(record: HawkRecord, speciesId: string): number {
  let others = 0;
  for (const id of Object.keys(record.quarry)) if (id !== speciesId) others = Math.max(others, lesson(record.quarry[id]));
  const own = lesson(known(record, speciesId));
  return own + (1 - own) * others * .35;
}

/** How it flies at this bird today. An old hawk comes out of the moult a little stronger. */
export function hawkAbility(record: HawkRecord, speciesId: string): HawkAbility {
  const fit = hawkFitness(record), craft = hawkCraft(record, speciesId), years = Math.min(3, record.season.year - 1);
  return {
    sprintSeconds: GOSHAWK.sprintSeconds - .9 + years * .15 + fit * 1.5,
    reaction: GOSHAWK.reaction + .04 - craft * .075,
    commitTurn: GOSHAWK.commitTurn - .08 + craft * .2,
  };
}

/* ------------------------------------------------------------- the calendar */

export const seasonFinished = (record: HawkRecord): boolean => record.season.outings >= OUTINGS_PER_SEASON;

/** The month its next hunt falls in; a finished season starts over in October. */
export function hawkMonth(record: HawkRecord): Month {
  if (seasonFinished(record)) return MONTHS_FLOWN[0];
  return MONTHS_FLOWN[Math.min(MONTHS_FLOWN.length - 1, Math.floor(record.season.outings / (OUTINGS_PER_SEASON / MONTHS_FLOWN.length)))];
}

/** The moult: the season goes in the book and the next begins. */
function moult(record: HawkRecord): HawkRecord {
  return { ...record, past: [...record.past, record.season].slice(-SEASONS_KEPT),
    season: { year: record.season.year + 1, outings: 0, flights: 0, catches: 0 } };
}

/** A hunt counts once the hawk first leaves the fist. */
export function beginOuting(record: HawkRecord): HawkRecord {
  const now = seasonFinished(record) ? moult(record) : record;
  return { ...now, season: { ...now.season, outings: now.season.outings + 1 } };
}

/** One flight at one bird, over: caught, or not. */
export function recordFlight(record: HawkRecord, speciesId: string, caught: boolean): HawkRecord {
  const was = known(record, speciesId), hit = caught ? 1 : 0;
  return { ...record,
    season: { ...record.season, flights: record.season.flights + 1, catches: record.season.catches + hit },
    quarry: { ...record.quarry, [speciesId]: { flights: was.flights + 1, catches: was.catches + hit } } };
}

export function lifetimeTally(record: HawkRecord): QuarryTally {
  let flights = 0, catches = 0;
  for (const tally of Object.values(record.quarry)) { flights += tally.flights; catches += tally.catches; }
  return { flights, catches };
}

/* ------------------------------------------------------------------- words */

export function fitnessWord(record: HawkRecord): string {
  const fit = hawkFitness(record);
  return fit < .25 ? 'Soft from the moult' : fit < .6 ? 'Getting fit' : fit < .85 ? 'Fit' : 'In hard condition';
}
export function craftWord(record: HawkRecord, speciesId: string): string {
  const { flights, catches } = known(record, speciesId);
  return !flights ? 'Never flown at' : !catches ? 'Not yet caught' : catches < 3 ? 'Entered' : catches < 8 ? 'Learning well' : 'Made';
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export function seasonLine(record: HawkRecord): string {
  const { season } = record;
  if (seasonFinished(record)) return `Season ${season.year} is over: ${plural(season.catches, 'bird')} from ${plural(season.flights, 'flight')}. After the moult, season ${season.year + 1} starts in October.`;
  return `Season ${season.year} · ${hawkMonth(record)} · hunt ${season.outings + 1} of ${OUTINGS_PER_SEASON}`;
}

/** What one hunt did for the hawk, for the field notes. */
export function outingNotes(before: HawkRecord, after: HawkRecord): string[] {
  if (after.season.year === before.season.year && after.season.outings === before.season.outings) return [];
  const notes: string[] = [], { name } = after, fresh = after.season.year !== before.season.year;
  for (const id of Object.keys(after.quarry)) {
    const was = craftWord(before, id), is = craftWord(after, id), bird = getSpecies(id).name.toLowerCase().replace('hungarian', 'Hungarian');
    if (known(before, id).catches === 0 && known(after, id).catches > 0) notes.push(`${name} took a first ${bird}.`);
    else if (was !== is && is === 'Learning well') notes.push(`${name} is learning ${bird}: it answers their breaks sooner now.`);
    else if (was !== is && is === 'Made') notes.push(`${name} is made to ${bird}. Few breaks will fool it.`);
  }
  if (!fresh && fitnessWord(before) !== fitnessWord(after)) notes.push(`${fitnessWord(after)}: the sprint lasts longer.`);
  notes.push(seasonFinished(after) ? seasonLine(after) : `Season ${after.season.year}: ${plural(after.season.catches, 'bird')} from ${plural(after.season.flights, 'flight')}. ${plural(OUTINGS_PER_SEASON - after.season.outings, 'hunt')} left.`);
  return notes;
}

/* ----------------------------------------------------------------- the save */

const count = (value: unknown, max = COUNT_MAX): number => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(max, Math.floor(value))) : 0;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
function tally(value: unknown): QuarryTally {
  const flights = object(value) ? count(value.flights) : 0;
  return { flights, catches: object(value) ? count(value.catches, flights) : 0 };
}
function seasonTally(value: unknown): HawkSeasonTally {
  return { year: Math.max(1, object(value) ? count(value.year, 999) : 1), outings: object(value) ? count(value.outings, OUTINGS_PER_SEASON) : 0, ...tally(value) };
}

/** Any stored value back to a sound record, or null when it is not one. */
export function readHawk(value: unknown): HawkRecord | null {
  if (!object(value) || value.version !== 1) return null;
  const quarry: Record<string, QuarryTally> = {};
  if (object(value.quarry)) for (const [id, entry] of Object.entries(value.quarry)) {
    let real = false;
    try { real = getSpecies(id).id === id; } catch { /* not a bird this game knows */ }
    const birds = tally(entry);
    if (real && birds.flights) quarry[id] = birds;
  }
  return { version: 1, name: hawkName(value.name), season: seasonTally(value.season),
    past: (Array.isArray(value.past) ? value.past : []).slice(-SEASONS_KEPT).map(seasonTally), quarry };
}

/** The stored text made canonical for a save file, or null to leave it out. */
export function normalizeHawkSetting(raw: string): string | null {
  if (raw.length > RECORD_MAX_CHARS) return null;
  try { const hawk = readHawk(JSON.parse(raw)); return hawk && JSON.stringify(hawk); } catch { return null; }
}

function defaultStorage(): StorageLike | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
export function loadHawk(storage: StorageLike | null = defaultStorage()): HawkRecord {
  try { return readHawk(JSON.parse(storage?.getItem(HAWK_KEY) ?? 'null')) ?? newHawk(); } catch { return newHawk(); }
}
/** False when it could not be written; the hunt goes on either way. */
export function saveHawk(record: HawkRecord, storage: StorageLike | null = defaultStorage()): boolean {
  try { if (!storage) return false; storage.setItem(HAWK_KEY, JSON.stringify(record)); return true; } catch { return false; }
}
