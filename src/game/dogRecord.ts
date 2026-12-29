import { AREAS } from './areas';
import { BREEDS, isFlusher } from './breeds';
import {
  awaitsFirstPoint,
  inLastSeason,
  isRetired,
  seasonsHunted,
  type Career,
  type DogLifetime,
  type KennelDog,
} from './career';
import {
  readHuntJournal,
  type CareerJournalEntry,
  type DogMilestone,
} from './huntJournal';
import { dateLabel, type SeasonDate } from './season';

/**
 * A pure, read-only view of one kennel dog's life from the facts the save
 * already keeps. Nothing here writes, migrates or reconstructs missing
 * history: cumulative counts come only from the dog's own record, and recent
 * days come only from journal entries that can be tied safely to this dog.
 */

export type DogRecordStatus = 'lead' | 'bracemate' | 'kennel' | 'last-season' | 'retired';
export type DogRecordFirstPointState = 'recorded' | 'ahead' | 'predates-record' | 'none';
export type DogRecordLifetimeNote = 'recorded' | 'empty' | 'unrecorded';

export interface DogRecordPartner {
  name: string;
  breedId: string;
  breedName: string;
}

export interface DogRecordDay {
  huntNumber: number;
  areaId: string;
  areaName: string;
  knownArea: boolean;
  date: SeasonDate;
  dateLabel: string;
  /** The dog's own after-hunt observation, when this journal entry kept one. */
  note: string;
  milestone: DogMilestone | null;
  /** The day's field note, which may name this dog and its ground. */
  story: string;
  next: string;
  solo: boolean;
  partner: DogRecordPartner | null;
  photo: string | null;
}

export interface DogRecordPlace {
  areaId: string;
  areaName: string;
  knownArea: boolean;
  recentDays: number;
  firstPoint: boolean;
  mostRecentHunt: number;
}

export interface DogRecordTraining {
  season: number;
  week: number;
  sessions: number;
  skillXp: number;
  dogXp: number;
}

export interface DogRecordScope {
  /** Valid entries currently held in the bounded career journal. */
  journalEntries: number;
  /** Entries that could be tied to this dog without guessing. */
  matchedEntries: number;
  /** Career hunts beyond the bounded journal, never attributed to the dog. */
  omittedOlderHunts: number;
  /** A former name recovered from the first point or an id-matched day. */
  formerName: string | null;
  /** Another kennel dog shares a name/breed used by this dog. */
  nameCollision: boolean;
  /** Entries that mention this dog's name/breed but are ambiguous. */
  ambiguousEntries: number;
  lifetimeNote: DogRecordLifetimeNote;
}

export interface DogFieldRecord {
  dogId: string;
  name: string;
  breedId: string;
  breedName: string;
  status: DogRecordStatus;
  statusLabel: string;
  working: boolean;
  enteredSeason: number;
  lastSeason: number | null;
  retiredSeason: number | null;
  retiredSeasons: number | null;
  /** A flushing dog: its finds are flushes, and it has no first point. */
  flusher: boolean;
  firstPointState: DogRecordFirstPointState;
  firstPoint: {
    huntNumber: number;
    areaId: string;
    areaName: string;
    knownArea: boolean;
    season: number;
    dateLabel: string | null;
    day: DogRecordDay | null;
  } | null;
  /** Newest first, matching the journal's own order. */
  days: DogRecordDay[];
  memory: DogRecordDay | null;
  places: DogRecordPlace[];
  bracemates: (DogRecordPartner & { days: number })[];
  soloDays: number;
  training: DogRecordTraining | null;
  /** Only this dog's own cumulative record; null when it was never kept. */
  lifetime: DogLifetime | null;
  scope: DogRecordScope;
}

const STATUS_LABELS: Record<DogRecordStatus, string> = {
  lead: 'Lead dog',
  bracemate: 'Bracemate',
  kennel: 'Kennel dog',
  'last-season': 'Last season',
  retired: 'On the porch',
};

const MILESTONES: Readonly<Record<DogMilestone, string>> = {
  'first-point': 'first point',
  'last-hunt': 'last hunt',
};

const areaInfo = (areaId: string) => {
  const area = AREAS.find((candidate) => candidate.id === areaId);
  return { areaName: area?.name ?? 'Unlisted hunting ground', knownArea: !!area };
};
const breedName = (breedId: string) => BREEDS.find((breed) => breed.id === breedId)?.name ?? breedId;
const nameKey = (name: string) => name.trim().toLocaleLowerCase();
const aliasKey = (breedId: string, name: string) => `${breedId}\u0000${nameKey(name)}`;

function statusOf(career: Career, dog: KennelDog): DogRecordStatus {
  if (isRetired(dog)) return 'retired';
  if (inLastSeason(career, dog)) return 'last-season';
  if (career.activeDogId === dog.id) return 'lead';
  if (career.braceDogId === dog.id) return 'bracemate';
  return 'kennel';
}

/**
 * Recover a dog's name at the time of its documented first point, but only
 * when that milestone entry can be tied to this dog and no other kennel dog.
 * A rename before the first point, or a brace of identical-looking dogs with
 * the same milestone, is left unmatched rather than guessed.
 */
function aliasesFor(career: Career, dog: KennelDog, journal: readonly CareerJournalEntry[]): {
  aliases: Set<string>;
  recoveredName: string | null;
} {
  const aliases = new Set<string>([nameKey(dog.name)]);
  let recoveredName: string | null = null;
  const first = dog.firstPoint;
  if (!first) return { aliases, recoveredName };
  const entry = journal.find((row) => row.huntNumber === first.huntNumber
    && row.areaId === first.areaId && row.date.season === first.season);
  if (!entry) return { aliases, recoveredName };
  const firstPointSlots = entry.dogs.filter((slot) => slot.breedId === dog.breedId && slot.milestone === 'first-point');
  // A valid explicit dogId on the milestone slot rules other dogs out; an
  // older id-less milestone still has to be uniquely claimable by this dog.
  const milestoneSlots = firstPointSlots.filter((slot) => !slot.dogId || slot.dogId === dog.id);
  const claimants = career.kennel.filter((candidate) => candidate.breedId === dog.breedId
    && candidate.firstPoint?.huntNumber === first.huntNumber
    && candidate.firstPoint.areaId === first.areaId
    && candidate.firstPoint.season === first.season
    && !firstPointSlots.some((slot) => slot.dogId && slot.dogId !== candidate.id));
  if (milestoneSlots.length !== 1 || claimants.length !== 1 || claimants[0].id !== dog.id) {
    return { aliases, recoveredName };
  }
  const slot = milestoneSlots[0];
  if (!slot.name.trim()) return { aliases, recoveredName };
  aliases.add(nameKey(slot.name));
  if (nameKey(slot.name) !== nameKey(dog.name)) recoveredName = slot.name;
  return { aliases, recoveredName };
}

/** Shared conservative name-index for old id-less journal slots. */
function journalIdentityIndex(career: Career, journal: readonly CareerJournalEntry[]): {
  allAliases: Map<string, Set<string>>;
  recoveredNames: Map<string, string | null>;
  owners: Map<string, Set<string>>;
} {
  const allAliases = new Map<string, Set<string>>();
  const recoveredNames = new Map<string, string | null>();
  for (const candidate of career.kennel) {
    const info = aliasesFor(career, candidate, journal);
    allAliases.set(candidate.id, info.aliases);
    recoveredNames.set(candidate.id, info.recoveredName);
  }
  // An alias (name + breed) belongs to a journal entry only when exactly one
  // kennel dog can claim it. Duplicate names never cross-attribute hunts.
  const owners = new Map<string, Set<string>>();
  for (const candidate of career.kennel) {
    for (const alias of allAliases.get(candidate.id) ?? []) {
      const key = aliasKey(candidate.breedId, alias);
      const set = owners.get(key) ?? new Set<string>();
      set.add(candidate.id);
      owners.set(key, set);
    }
  }
  return { allAliases, recoveredNames, owners };
}

function matchedSlots(entry: CareerJournalEntry, dog: KennelDog, owners: Map<string, Set<string>>) {
  return entry.dogs.flatMap((slot, index) => {
    // New entries carry a stable kennel id. It is authoritative: a renamed
    // dog still matches, while an unknown or mismatched id never falls back
    // to name/breed. Older id-less entries keep the conservative alias rule.
    if (slot.dogId !== undefined) {
      return [{ index, slot, belongs: slot.dogId === dog.id, ambiguous: false }];
    }
    if (slot.breedId !== dog.breedId) return [];
    const ownerIds = owners.get(aliasKey(slot.breedId, slot.name));
    const ambiguous = !!ownerIds?.has(dog.id) && ownerIds.size > 1;
    const belongs = ownerIds?.size === 1 && ownerIds.has(dog.id);
    return [{ index, slot, belongs, ambiguous }];
  });
}

/** One dog's field record from save facts alone. Pure and non-mutating. */
export function buildDogRecord(career: Career, dogOrId: KennelDog | string): DogFieldRecord {
  const dog = typeof dogOrId === 'string'
    ? career.kennel.find((candidate) => candidate.id === dogOrId)
    : career.kennel.find((candidate) => candidate.id === dogOrId.id) ?? dogOrId;
  if (!dog) throw new Error('Unknown kennel dog.');
  const journal = readHuntJournal(career);
  const { allAliases, recoveredNames, owners } = journalIdentityIndex(career, journal);
  const targetAliases = allAliases.get(dog.id) ?? new Set<string>([nameKey(dog.name)]);
  let nameCollision = false;
  for (const alias of targetAliases) {
    if ((owners.get(aliasKey(dog.breedId, alias))?.size ?? 0) > 1) nameCollision = true;
  }

  const days: DogRecordDay[] = [];
  let ambiguousEntries = 0;
  let formerName: string | null = null;
  const recovered = recoveredNames.get(dog.id) ?? null;
  for (const entry of journal) {
    const matched = matchedSlots(entry, dog, owners);
    const belonging = matched.filter((row) => row.belongs);
    if (belonging.length !== 1) {
      if (belonging.length > 1 || matched.some((row) => row.ambiguous)) ambiguousEntries++;
      continue;
    }
    const { index, slot } = belonging[0];
    const other = entry.dogs.find((_, slotIndex) => slotIndex !== index) ?? null;
    const partner = other
      ? { name: other.name, breedId: other.breedId, breedName: breedName(other.breedId) }
      : null;
    const area = areaInfo(entry.areaId);
    const legacyRecovered = slot.dogId === undefined && recovered
      && nameKey(slot.name) === nameKey(recovered) && nameKey(recovered) !== nameKey(dog.name);
    if (formerName === null && nameKey(slot.name) !== nameKey(dog.name) && (slot.dogId !== undefined || legacyRecovered)) {
      formerName = slot.name;
    }
    days.push({
      huntNumber: entry.huntNumber,
      areaId: entry.areaId,
      areaName: area.areaName,
      knownArea: area.knownArea,
      date: { ...entry.date },
      dateLabel: dateLabel(entry.date),
      note: slot.note ?? '',
      milestone: slot.milestone ?? null,
      story: entry.story ?? '',
      next: entry.next ?? '',
      solo: entry.dogs.length === 1,
      partner,
      photo: entry.photo ?? null,
    });
  }

  const first = dog.firstPoint;
  const firstArea = first ? areaInfo(first.areaId) : null;
  const firstDay = first ? days.find((day) => day.huntNumber === first.huntNumber
    && day.areaId === first.areaId) ?? null : null;
  const firstPointState: DogRecordFirstPointState = first ? 'recorded'
    : isFlusher(dog.breedId) ? 'none' : awaitsFirstPoint(dog) ? 'ahead' : 'predates-record';

  const placeMap = new Map<string, DogRecordPlace>();
  for (const day of days) {
    const current = placeMap.get(day.areaId);
    if (current) {
      current.recentDays += 1;
      current.mostRecentHunt = Math.max(current.mostRecentHunt, day.huntNumber);
    } else placeMap.set(day.areaId, {
      areaId: day.areaId, areaName: day.areaName, knownArea: day.knownArea,
      recentDays: 1, firstPoint: false, mostRecentHunt: day.huntNumber,
    });
  }
  if (first && firstArea) {
    const current = placeMap.get(first.areaId);
    if (current) current.firstPoint = true;
    else placeMap.set(first.areaId, {
      areaId: first.areaId, areaName: firstArea.areaName, knownArea: firstArea.knownArea,
      recentDays: 0, firstPoint: true, mostRecentHunt: first.huntNumber,
    });
  }
  const places = [...placeMap.values()].sort((a, b) => b.recentDays - a.recentDays
    || b.mostRecentHunt - a.mostRecentHunt || a.areaName.localeCompare(b.areaName));

  const partnerMap = new Map<string, DogRecordPartner & { days: number }>();
  let soloDays = 0;
  for (const day of days) {
    if (day.solo) soloDays++;
    if (!day.partner) continue;
    const key = aliasKey(day.partner.breedId, day.partner.name);
    const current = partnerMap.get(key);
    if (current) current.days += 1;
    else partnerMap.set(key, { ...day.partner, days: 1 });
  }
  const bracemates = [...partnerMap.values()].sort((a, b) => b.days - a.days
    || a.name.localeCompare(b.name));

  const memory = firstDay ?? days.find((day) => day.milestone || day.story || day.note) ?? days[0] ?? null;
  const training = dog.training && dog.training.sessions > 0 ? {
    season: dog.training.season,
    week: dog.training.week,
    sessions: dog.training.sessions,
    skillXp: dog.training.skillXp,
    dogXp: dog.training.dogXp,
  } : null;
  const lifetime = dog.lifetime ? { ...dog.lifetime } : null;
  const lifetimeNote: DogRecordLifetimeNote = lifetime ? 'recorded'
    : awaitsFirstPoint(dog) || (isFlusher(dog.breedId) && dog.xp === 0) ? 'empty' : 'unrecorded';
  const status = statusOf(career, dog);
  return {
    dogId: dog.id,
    name: dog.name,
    breedId: dog.breedId,
    breedName: breedName(dog.breedId),
    status,
    statusLabel: STATUS_LABELS[status],
    working: !isRetired(dog),
    enteredSeason: Number.isFinite(dog.bornSeason) ? dog.bornSeason : 1,
    lastSeason: dog.lastSeason ?? null,
    retiredSeason: dog.retiredSeason ?? null,
    retiredSeasons: isRetired(dog) ? seasonsHunted(dog) : null,
    flusher: isFlusher(dog.breedId),
    firstPointState,
    firstPoint: first && firstArea ? {
      huntNumber: first.huntNumber,
      areaId: first.areaId,
      areaName: firstArea.areaName,
      knownArea: firstArea.knownArea,
      season: first.season,
      dateLabel: firstDay?.dateLabel ?? null,
      day: firstDay,
    } : null,
    days,
    memory,
    places,
    bracemates,
    soloDays,
    training,
    lifetime,
    scope: {
      journalEntries: journal.length,
      matchedEntries: days.length,
      omittedOlderHunts: Math.max(0, career.hunts - journal.length),
      formerName,
      nameCollision,
      ambiguousEntries,
      lifetimeNote,
    },
  };
}

/**
 * On an explicit rename only, attach the dog's stable id to old id-less slots
 * that the record already attributed uniquely and reliably to this dog. Never
 * touches explicit/mismatched ids, ambiguous names, or unreliably identifiable
 * notes; never runs on load, preview or history rendering.
 */
export function bindReliableJournalDogIds(career: Career, dogId: string): Career {
  const dog = career.kennel.find((candidate) => candidate.id === dogId);
  if (!dog || !career.recentHunts?.length) return career;
  const journal = readHuntJournal(career);
  if (!journal.length) return career;
  const { owners } = journalIdentityIndex(career, journal);
  const rawCounts = new Map<number, number>();
  for (const row of career.recentHunts) rawCounts.set(row.huntNumber, (rawCounts.get(row.huntNumber) ?? 0) + 1);
  const bindings = new Map<number, { index: number; name: string; breedId: string }>();
  for (const entry of journal) {
    if ((rawCounts.get(entry.huntNumber) ?? 0) !== 1) continue;
    const matched = matchedSlots(entry, dog, owners);
    const belonging = matched.filter((row) => row.belongs);
    if (belonging.length !== 1) continue;
    const row = belonging[0];
    if (row.slot.dogId !== undefined) continue;
    bindings.set(entry.huntNumber, { index: row.index, name: row.slot.name, breedId: row.slot.breedId });
  }
  let changed = false;
  const recentHunts = career.recentHunts.map((entry) => {
    const binding = bindings.get(entry.huntNumber);
    if (!binding) return entry;
    const slot = entry.dogs[binding.index];
    if (!slot || slot.dogId !== undefined || slot.name !== binding.name || slot.breedId !== binding.breedId) return entry;
    changed = true;
    return {
      ...entry,
      dogs: entry.dogs.map((candidate, index) => index === binding.index ? { ...candidate, dogId: dog.id } : candidate),
    };
  });
  return changed ? { ...career, recentHunts } : career;
}

/** Plain milestone wording shared by Kennel and field notes. */
export function dogMilestoneLabel(milestone: DogMilestone | null): string {
  return milestone ? MILESTONES[milestone] : '';
}
