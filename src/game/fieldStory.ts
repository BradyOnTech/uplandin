import { getArea, getDropPoint } from './areas';
import { dogPoints } from './dogReport';
import { huntAreaAt } from './huntAreas';
import { getSpecies } from './species';
import type { DogWork, FieldRiseObservation, HuntState } from './state';

/**
 * The day as a field partner would tell it back: one or two specific lines
 * drawn only from what happened, never from hidden birds or stocking.
 * Pure: it reads the finished hunt and never settles, rolls or mutates it.
 */
export interface FieldStory {
  lines: string[];
  /** The concrete next thing to try, or null when the day needs no nudge. */
  next: string | null;
}

export interface FieldStoryCareerAward {
  name: string;
  firstPoint?: boolean;
  lastHunt?: boolean;
}

export interface FieldStoryCareer {
  dogAwards: readonly FieldStoryCareerAward[];
}

export interface FieldFalconryFacts {
  flights: number;
  catches: number;
  recovered: number;
  misses: number;
  recalls: number;
}

export interface FieldTrainingFacts {
  drillName: string;
  /** Stable drill id, when known, for a next step that fits the exercise. */
  drillId?: string;
  score: number;
  medal: string;
  completed: boolean;
  roundsCompleted: number;
  rounds: number;
}

export interface FieldStoryOptions {
  /** Active dog names by slot (lead first, bracemate second when present). */
  dogNames?: readonly string[];
  /** Active field time, when the caller has it; never invented by the story. */
  seconds?: number;
  career?: FieldStoryCareer | null;
  mode?: 'hunt' | 'falconry' | 'training';
  falconry?: FieldFalconryFacts | null;
  training?: FieldTrainingFacts | null;
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'] as const;

function numberWord(n: number): string {
  return n >= 0 && n < WORDS.length ? WORDS[n] : String(n);
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${numberWord(n)} ${n === 1 ? one : many}`;
}

function capital(value: string): string {
  return value.length ? value[0].toUpperCase() + value.slice(1) : value;
}

const SPECIES_WORDS: Readonly<Record<string, readonly [string, string]>> = {
  bobwhite: ['bobwhite', 'bobwhite'],
  ringneck: ['pheasant', 'pheasants'],
  'ruffed-grouse': ['ruffed grouse', 'ruffed grouse'],
  woodcock: ['woodcock', 'woodcock'],
  sharptail: ['sharptail', 'sharptails'],
  hun: ['Hun', 'Huns'],
  chukar: ['chukar', 'chukar'],
  'prairie-chicken': ['prairie chicken', 'prairie chickens'],
  'blue-grouse': ['blue grouse', 'blue grouse'],
  'california-quail': ['California quail', 'California quail'],
  'gambels-quail': ["Gambel's quail", "Gambel's quail"],
  'scaled-quail': ['scaled quail', 'scaled quail'],
  'mearns-quail': ['Montezuma quail', 'Montezuma quail'],
  'mountain-quail': ['mountain quail', 'mountain quail'],
};

function speciesName(id: string, n: number): string {
  const words = SPECIES_WORDS[id];
  if (words) return n === 1 ? words[0] : words[1];
  return getSpecies(id).name.toLowerCase();
}

/** "one bobwhite" / "three bobwhite"; plural where the ground's tongue says so. */
function birds(n: number, speciesId?: string): string {
  if (!speciesId) return count(n, 'bird');
  return `${numberWord(n)} ${speciesName(speciesId, n)}`;
}

/** The place the observed rise happened: named area, nearby landmark, or entry. */
function placePhrase(hunt: HuntState, pos?: { x: number; y: number }): string {
  const area = getArea(hunt.areaId);
  const drop = getDropPoint(area, hunt.dropPointId);
  if (pos) {
    const named = huntAreaAt(area, pos.x, pos.y);
    if (named) return `in ${named.name}`;
    let nearest: { name: string; distance: number } | null = null;
    for (const landmark of area.landmarks) {
      const distance = Math.hypot(landmark.position.x - pos.x, landmark.position.y - pos.y);
      if (!nearest || distance < nearest.distance) nearest = { name: landmark.name, distance };
    }
    if (nearest && nearest.distance <= 120 && nearest.name !== drop.name) return `near the ${nearest.name}`;
  }
  return `at ${drop.name}`;
}

/** Wind, weather and light only when the hunt actually recorded them. */
function dayClause(hunt: HuntState): string {
  const time = hunt.timeOfDay;
  const timed = time === 'dawn' ? 'at dawn' : time === 'morning' ? 'in the morning' : time === 'noon' ? 'at noon'
    : time === 'evening' ? 'in the evening' : time === 'lastlight' ? 'at last light' : '';
  const glow = hunt.condition === 'frost' ? 'frosty' : hunt.condition === 'hot' ? 'hot' : '';
  const wet = hunt.condition === 'rain' ? 'rainy' : hunt.condition === 'snow' ? 'snowy' : '';
  const wind = hunt.windStrength === 'breezy' ? 'breezy' : hunt.windStrength === 'strong' ? 'windy' : '';
  if (time === 'morning' || time === 'evening') {
    const adjectives = [wet || glow, wind].filter(Boolean);
    return adjectives.length ? `on a ${adjectives.join(', ')} ${time}` : `in the ${time}`;
  }
  const weather = hunt.condition === 'rain' ? 'the rain' : hunt.condition === 'snow' ? 'the snow'
    : hunt.condition === 'frost' ? 'the frost' : hunt.condition === 'hot' ? 'the heat' : '';
  const windClause = hunt.windStrength === 'strong' ? 'a strong wind' : hunt.windStrength === 'breezy' ? 'a breeze' : '';
  const inside = [weather, windClause].filter(Boolean).join(' and ');
  if (inside) return timed ? `in ${inside} ${timed}` : `in ${inside}`;
  return timed;
}

/** "At South Gate on a frosty morning" — the setting comes before the action. */
function scenePhrase(hunt: HuntState, pos?: { x: number; y: number }): string {
  const place = placePhrase(hunt, pos);
  const day = dayClause(hunt);
  return capital(`${place}${day ? ` ${day}` : ''}`);
}

/** Evidence that a dog actually left heel/rest and worked this hunt. */
function workHasActivity(work: DogWork | undefined): boolean {
  if (!work) return false;
  return (work.activeWorkMs ?? 0) > 0 || work.pointFlushes > 0 || (work.flushes ?? 0) > 0 || work.retrieves > 0 || dogPoints(work) > 0
    || (work.backs ?? 0) > 0 || (work.breaks ?? 0) > 0 || (work.bumps ?? 0) > 0 || (work.creeps ?? 0) > 0
    || (work.relocations ?? 0) > 0 || (work.unproductive ?? 0) > 0 || (work.deadFinds ?? 0) > 0
    || (work.deadMisses ?? 0) > 0;
}

/** Slots that actually worked or carry a name; never invent a bracemate. */
function activeSlots(hunt: HuntState, names: readonly string[]): number[] {
  const slots: number[] = [];
  for (let slot = 0; slot < Math.max(names.length, 1); slot++) {
    const work = hunt.dogWork[slot];
    if (!work) continue;
    if (names[slot]?.trim() || workHasActivity(work)) slots.push(slot);
  }
  return slots;
}

/** Name of the dog credited with a rise's point; empty when unknown. */
function risePointingName(rise: FieldRiseObservation, names: readonly string[], slots: readonly number[]): string {
  if (!rise.pointed) return '';
  if (typeof rise.pointingSlot === 'number') return names[rise.pointingSlot]?.trim() || '';
  // Older observations did not store a slot; only a solo dog is unambiguous.
  return slots.length <= 1 ? names[slots[0]]?.trim() || '' : '';
}

function riseFirstClause(rise: FieldRiseObservation, names: readonly string[], slots: readonly number[]): string {
  const riseText = birds(rise.birdsUp, rise.speciesId);
  const flusher = typeof rise.flushingSlot === 'number' ? names[rise.flushingSlot]?.trim() || '' : '';
  if (!rise.pointed) return flusher ? `${flusher} put up ${riseText}` : `${riseText} went up without a point`;
  const dog = risePointingName(rise, names, slots);
  if (dog && flusher) return `${dog} held ${riseText} and ${flusher} put ${rise.birdsUp === 1 ? 'it' : 'them'} up`;
  return dog ? `${dog} held ${riseText}` : `${riseText} went up off a point`;
}

/** A single dog's retrieval is attributable only when its count matches the day. */
function uniqueRetrieverName(hunt: HuntState, names: readonly string[], slots: readonly number[], retrieved: number): string {
  if (retrieved <= 0) return '';
  const retrieverSlots = slots.filter((slot) => (hunt.dogWork[slot]?.retrieves ?? 0) > 0);
  if (retrieverSlots.length !== 1) return '';
  const slot = retrieverSlots[0];
  if ((hunt.dogWork[slot]?.retrieves ?? 0) !== retrieved) return '';
  return names[slot]?.trim() || '';
}

function mistakeNextFor(hunt: HuntState, names: readonly string[], slots: readonly number[]): string | null {
  for (const slot of slots) {
    const next = mistakeNext(hunt.dogWork[slot], names[slot]?.trim() || '');
    if (next) return next;
  }
  return null;
}

/** In a brace, do not address a recall/send command to an arbitrary dog. */
function retrieveCommandDog(names: readonly string[], slots: readonly number[]): string {
  return slots.length <= 1 ? names[slots[0]]?.trim() || 'the dog' : 'a dog';
}

/** A brace note only when the work identifies who backed whose point. */
function braceNote(hunt: HuntState, names: readonly string[], slots: readonly number[], pointingName = ''): string | null {
  if (slots.length < 2) return null;
  const backers = slots.filter((slot) => (hunt.dogWork[slot]?.backs ?? 0) > 0);
  if (backers.length === 1) {
    const backer = names[backers[0]]?.trim();
    if (backer) {
      const otherPointers = slots.filter((slot) => slot !== backers[0] && dogPoints(hunt.dogWork[slot]) > 0);
      const other = otherPointers.length === 1 ? names[otherPointers[0]]?.trim() || '' : '';
      const pointer = other || pointingName;
      return `${backer} backed ${pointer ? `${pointer}'s` : 'a'} point.`;
    }
  }
  return null;
}

function mistakeNext(work: DogWork | undefined, name: string): string | null {
  if (!work) return null;
  const dog = name || 'the dog';
  if ((work.breaks ?? 0) > 0) return `Steady ${dog} with whoa before walking in on the next point.`;
  if (((work.bumps ?? 0) + (work.creeps ?? 0)) > 0) return `Give ${dog} a little more room on the next covey.`;
  if ((work.unproductive ?? 0) > 0) return `Send ${dog} in with Hunt on to relocate the next runner.`;
  return null;
}

function shotsTail(shots: number | undefined, risesCount: number, downed: number, retrieved: number, lost: number, retriever = ''): string {
  if (retrieved > 0) {
    const brought = retriever ? `${retriever} brought ${count(retrieved, 'bird')} to hand` : `${count(retrieved, 'bird')} brought to hand`;
    if (shots !== undefined && risesCount === 1 && shots > 0) {
      return `${count(shots, 'shot')}, ${brought}`;
    }
    return brought;
  }
  if (lost > 0) return `${count(lost, 'bird')} down but not brought to hand`;
  if (downed > 0) return `${count(downed, 'bird')} down but not brought to hand`;
  if (shots === 0) return 'no shot was fired';
  if (shots !== undefined && shots > 0) {
    return `${count(shots, 'shot')}, no bird came down`;
  }
  return 'no bird came down';
}

/** Only a single observed rise can own the day's shot total without ambiguity. */
function singleRiseShotTail(shots: number | undefined, risesCount: number, downed: number, retrieved: number, retriever = ''): string | null {
  if (shots === undefined || shots <= 0 || risesCount !== 1) return null;
  if (retrieved > 0) {
    const brought = retriever ? `${retriever} brought ${count(retrieved, 'bird')} to hand` : `${count(retrieved, 'bird')} brought to hand`;
    return `${count(shots, 'shot')}, ${brought}`;
  }
  if (downed > 0) return `${count(shots, 'shot')}, ${count(downed, 'bird')} down`;
  return null;
}

function dayCounts(hunt: HuntState) {
  const retrieved = hunt.birds.filter((bird) => bird.state === 'retrieved').length;
  const downed = hunt.downed;
  const lost = hunt.lostBirds ?? 0;
  const escaped = hunt.escaped;
  const rises = hunt.fieldObservations?.rises ?? [];
  const shots = hunt.fieldObservations?.shotsFired;
  return { retrieved, downed, lost, escaped, rises, shots };
}

function observedSpecies(hunt: HuntState): string | undefined {
  const order = ['retrieved', 'downed', 'escaped'] as const;
  for (const state of order) {
    const bird = hunt.birds.find((candidate) => candidate.state === state);
    if (bird) return bird.speciesId;
  }
  return undefined;
}

function times(n: number): string {
  return n === 1 ? 'once' : n === 2 ? 'twice' : `${numberWord(n)} times`;
}

function falconryStory(hunt: HuntState, options: FieldStoryOptions): FieldStory {
  const names = options.dogNames ?? [];
  const lead = names[0]?.trim() || '';
  const work = hunt.dogWork[0];
  const points = work ? dogPoints(work) : 0;
  const worked = workHasActivity(work);
  const facts = options.falconry;
  const scene = scenePhrase(hunt);
  if (facts) {
    if (facts.flights === 0) {
      const line = worked
        ? `${scene}, the goshawk stayed on the fist and ${lead ? `${lead} worked the cover` : 'the field stayed quiet'}.`
        : `${scene}, the goshawk stayed on the fist${lead ? ` and the session ended before ${lead} could work the cover` : ' and the field stayed quiet'}.`;
      return { lines: [line], next: 'Give the hawk a slip when a bird is in front of you and the dog is steady.' };
    }
    const catches = facts.catches === 0 ? 'no catch' : count(facts.catches, 'catch', 'catches');
    const recovered = facts.recovered === 0 ? 'no bird recovered' : `${count(facts.recovered, 'bird')} recovered`;
    const line = `${scene}, the goshawk went off the fist ${times(facts.flights)}${points > 0 && lead ? ` while ${lead} held ${count(points, 'point')}` : ''}: `
      + `${catches}, ${recovered}.`;
    const next = facts.misses > 0
      ? 'Give the hawk a cleaner slip on the next flight; the dog is already doing its part.'
      : lead && points > 0 ? `Keep ${lead} steady on the next point while the hawk works.` : null;
    return { lines: [line], next };
  }
  const recovered = hunt.birds.filter((bird) => bird.state === 'retrieved').length;
  const line = recovered > 0
    ? `${scene}, the goshawk brought ${count(recovered, 'bird')} to hand${lead && worked ? ` while ${lead} worked beside it` : ''}.`
    : `${scene}, the goshawk flew without a bird to show for it${lead && worked ? `, and ${lead} worked the cover` : ''}.`;
  return {
    lines: [line],
    next: recovered > 0 ? null : 'Work the dog into fresh cover and wait for a clean slip before casting the hawk off.',
  };
}

const TRAINING_FOCUS: Readonly<Record<string, string>> = {
  'planted-birds': 'a steady point through the flush and walk-in',
  'marked-retrieve': 'a steady mark and a delivery to hand',
  'hunt-dead': 'a marked fall found without a hand cue',
  quartering: 'every marked patch worked on a cast',
  whoa: 'a held dog through the bird and release',
  recall: 'a prompt return, a pause and a clean cast-off',
  honoring: 'a respectful back behind the mentor',
  relocation: 'a runner relocated to a fresh point',
  conditioning: 'the full route worked with a calm recovery at heel',
  'field-trial': 'all four stations clean in one pass',
};

/** Training is repetitions and a dog, never a bag or a shot. */
export function buildTrainingStory(facts: FieldTrainingFacts, dogName = ''): FieldStory {
  const dog = dogName.trim() || 'the dog';
  const drill = facts.drillName.toLowerCase();
  const rounds = count(facts.rounds, 'repetition');
  const done = count(facts.roundsCompleted, 'repetition');
  const focus = facts.drillId ? TRAINING_FOCUS[facts.drillId] : undefined;
  const line = facts.completed
    ? `${capital(dog)} completed ${done} of ${drill} for ${facts.medal} (${facts.score}/100).`
    : facts.roundsCompleted === 0
      ? `${capital(dog)} started ${drill} but did not finish a repetition (${facts.score}/100).`
      : `${capital(dog)} completed ${numberWord(facts.roundsCompleted)} of ${rounds} in ${drill} (${facts.score}/100).`;
  const next = facts.completed
    ? `Repeat ${drill} until ${dog} can do it cleanly${focus ? ` — ${focus}` : ''}.`
    : facts.roundsCompleted === 0
      ? `Return to ${drill} and finish the repetitions${focus ? ` — ${focus}` : ''}.`
      : `Return to ${drill} and finish the remaining repetition${focus ? ` — ${focus}` : ''}.`;
  return { lines: [line], next };
}

/**
 * Build the after-hunt field note. It speaks from recorded rises, shots,
 * completed retrieves, losses and dog work only; an unknown outcome is left
 * unclaimed rather than turned into a pass, miss or point.
 */
export function buildFieldStory(hunt: HuntState, options: FieldStoryOptions = {}): FieldStory {
  if (options.training) return buildTrainingStory(options.training, options.dogNames?.[0]);
  if (options.mode === 'falconry' || hunt.huntingMethod === 'goshawk') return falconryStory(hunt, options);
  if (options.mode === 'training') return { lines: [], next: null };

  const names = options.dogNames ?? [];
  const slots = activeSlots(hunt, names);
  const firstNamed = names[slots[0]]?.trim() || '';
  const { retrieved, downed, lost, escaped, rises, shots } = dayCounts(hunt);
  const firstRise: FieldRiseObservation | undefined = rises[0];
  const firstPointing = firstRise ? risePointingName(firstRise, names, slots) : '';
  const firsts = options.career?.dogAwards.filter((award) => award.firstPoint).map((award) => award.name) ?? [];
  const species = firstRise?.speciesId ?? observedSpecies(hunt);
  const braceRetriever = slots.length > 1 && retrieved > 0 ? uniqueRetrieverName(hunt, names, slots, retrieved) : '';
  const outcome = shotsTail(shots, rises.length, downed, retrieved, lost, braceRetriever);
  const bracemateLine = braceNote(hunt, names, slots, firstPointing);
  const mistake = mistakeNextFor(hunt, names, slots);
  const dropName = getDropPoint(getArea(hunt.areaId), hunt.dropPointId).name;

  // ---- First point(s): the day's clearest milestone -------------------------
  if (firsts.length > 0) {
    // Attach a rise only when its recorded pointing slot (or a solo dog)
    // belongs to this first-point dog. A legacy brace rise stays unattributed.
    const firstDogRise = firsts.length === 1
      ? rises.find((rise) => rise.pointed && (
          slots.length <= 1
          || (typeof rise.pointingSlot === 'number' && names[rise.pointingSlot]?.trim() === firsts[0])
        ))
      : undefined;
    const place = placePhrase(hunt, firstDogRise?.pos);
    const day = dayClause(hunt);
    const scene = capital(`${place}${day ? ` ${day}` : ''}`);
    const sceneLower = scene.replace(/^[A-Z]/, (letter) => letter.toLowerCase());
    let line: string;
    if (firsts.length === 1 && firstDogRise) {
      const rise = birds(firstDogRise.birdsUp, firstDogRise.speciesId);
      const detail = singleRiseShotTail(shots, rises.length, downed, retrieved, braceRetriever) ?? outcome;
      line = rises.length > 1
        ? `${firsts[0]}'s first point came ${sceneLower}: ${rise} went up; across the day, ${detail}.`
        : `${firsts[0]}'s first point came ${sceneLower}: ${rise} went up, ${detail}.`;
    } else if (firsts.length === 1) {
      line = `${firsts[0]}'s first point came ${sceneLower}; ${outcome}.`;
    } else {
      line = `${scene}, ${firsts.slice(0, 2).join(' and ')} each had a first point; ${outcome}.`;
    }
    const firstRef = firsts[0] || firstNamed || 'the dog';
    let next: string | null = null;
    if (retrieved === 0) {
      if (lost > 0 || downed > 0) next = `Mark the fall and send ${retrieveCommandDog(names, slots)} with Dead bird; a retrieve to hand is the next step.`;
      else if (shots === 0) next = `The next step is a bird in the bag; mount when the next covey rises behind ${firstRef}'s point.`;
      else next = `The next step is a retrieve to hand for ${firstRef}.`;
    } else if (mistake) next = mistake;
    const lines = [line];
    if (bracemateLine && firsts.length > 1) lines.push(bracemateLine);
    return { lines: lines.slice(0, 2), next };
  }

  // ---- Birds in the bag -----------------------------------------------------
  if (retrieved > 0) {
    const lines: string[] = [];
    const manyRises = rises.length > 1;
    if (firstRise) {
      const scene = scenePhrase(hunt, firstRise.pos);
      const firstClause = riseFirstClause(firstRise, names, slots);
      if (manyRises) {
        lines.push(`${scene}, ${firstClause}.`);
        lines.push(`${bracemateLine ? `${bracemateLine} ` : ''}Across the day, ${outcome}.`);
      } else {
        lines.push(`${scene}, ${firstClause}; ${outcome}.`);
      }
    } else {
      const scene = scenePhrase(hunt);
      const speciesWord = species ? `a ${speciesName(species, 1)}` : count(retrieved, 'bird');
      const bringer = braceRetriever || (slots.length <= 1 ? firstNamed : '');
      if (bringer) {
        lines.push(retrieved === 1
          ? `${scene}, ${bringer} brought ${speciesWord} to hand.`
          : `${scene}, ${bringer} brought ${count(retrieved, 'bird')} to hand.`);
      } else {
        lines.push(`${scene}, ${count(retrieved, 'bird')} came to hand.`);
      }
    }
    const finderSlot = slots.find((slot) => (hunt.dogWork[slot]?.deadFinds ?? 0) > 0);
    if (!manyRises && finderSlot !== undefined) {
      const finder = names[finderSlot]?.trim() || 'The dog';
      lines.push(`${finder} hunted down an unmarked fall and brought it to hand.`);
    } else if (!manyRises && bracemateLine) {
      lines.push(bracemateLine);
    }
    let next = mistake;
    if (!next && lost > 0) next = `Mark the next fall and send ${retrieveCommandDog(names, slots)} with Dead bird.`;
    return { lines: lines.slice(0, 2), next };
  }

  // ---- A bird down but not brought to hand ----------------------------------
  if (lost > 0 || downed > 0) {
    const countDown = lost > 0 ? lost : downed;
    const scene = firstRise ? scenePhrase(hunt, firstRise.pos) : scenePhrase(hunt);
    const manyRises = rises.length > 1;
    const end = manyRises ? 'did not come to hand' : 'stayed in the cover';
    const line = firstRise
      ? `${scene}, ${riseFirstClause(firstRise, names, slots)}; ${manyRises ? 'across the day, ' : ''}${count(countDown, 'bird')} went down and ${end}.`
      : `${scene}, ${count(countDown, 'bird')} went down and was not brought to hand.`;
    const lines = [line];
    if (bracemateLine) lines.push(bracemateLine);
    return {
      lines: lines.slice(0, 2),
      next: `Mark the fall and send ${retrieveCommandDog(names, slots)} with Dead bird; that retrieve is worth another walk.`,
    };
  }

  // ---- Zero-bird day with birds seen up -------------------------------------
  if (rises.length > 0) {
    const rise = firstRise!;
    const scene = scenePhrase(hunt, rise.pos);
    const firstClause = riseFirstClause(rise, names, slots);
    const outcomeText = shotsTail(shots, rises.length, downed, retrieved, lost, braceRetriever);
    const lines: string[] = [];
    const manyRises = rises.length > 1;
    if (manyRises) {
      lines.push(`${scene}, ${firstClause}.`);
      lines.push(`${bracemateLine ? `${bracemateLine} ` : ''}Across the day, ${outcomeText}.`);
    } else {
      lines.push(`${scene}, ${firstClause}; ${outcomeText}.`);
      if (bracemateLine) lines.push(bracemateLine);
    }
    const pointingDog = risePointingName(rise, names, slots);
    const pointerRef = pointingDog || (slots.length <= 1 ? firstNamed : '');
    let next: string;
    if (mistake) next = mistake;
    else if (typeof rise.flushingSlot === 'number' && !rise.pointed) next = `Walk the thick cover again with the gun ready; ${names[rise.flushingSlot]?.trim() || 'a flushing dog'} gives no point before a bird goes up.`;
    else if (shots === 0) next = `The birds are here to be worked again; on the next point, mount when the covey rises behind ${pointingDog ? `${pointingDog}'s` : 'the dog’s'} point.`;
    else if (pointerRef) next = shots !== undefined
      ? `Walk the same cover again and let ${pointerRef} set the next point before you step in.`
      : `Work the same cover again and let ${pointerRef} set the next point before you step in.`;
    else next = shots !== undefined
      ? 'Walk the same cover again and wait for the next point before stepping in.'
      : 'Work the same cover again and wait for the next point before stepping in.';
    return { lines: lines.slice(0, 2), next };
  }

  // ---- Uneventful day: no bird came to hand --------------------------------
  const scene = scenePhrase(hunt);
  const tracked = hunt.fieldObservations?.rises !== undefined;
  const workingSlots = slots.filter((slot) => workHasActivity(hunt.dogWork[slot]));
  const hasWork = workingSlots.length > 0;
  const workingNames = workingSlots.map((slot) => names[slot]?.trim() || '').filter(Boolean);
  const actor = workingNames.length > 1 ? workingNames.slice(0, 2).join(' and ')
    : workingNames[0] || (workingSlots.length > 1 ? 'the dogs' : 'the dog');
  const pointingSlots = slots.filter((slot) => dogPoints(hunt.dogWork[slot]) > 0);
  const hasPoint = pointingSlots.length > 0;
  const pointDog = pointingSlots.length === 1 ? names[pointingSlots[0]]?.trim() || '' : '';
  const shortOfQuiet = pointingSlots.length > 0 || workingSlots.some((slot) => {
    const work = hunt.dogWork[slot];
    return (work.breaks ?? 0) + (work.bumps ?? 0) + (work.creeps ?? 0) + (work.unproductive ?? 0) + (work.deadMisses ?? 0) > 0;
  });
  // End hunt is the normal close on a quiet day; only a brief ended session
  // with little active work loses the "clean" claim.
  const activeMs = Math.max(0, ...workingSlots.map((slot) => hunt.dogWork[slot].activeWorkMs ?? 0));
  const briefSession = hunt.fieldSessionEnded === true && activeMs < 60_000;
  let line: string;
  if (!hasWork) {
    // A session cut short before the dog could work, or a historical fixture
    // that never recorded active work, must not claim cover was worked.
    line = tracked
      ? `${scene}, no bird came to hand${firstNamed ? `; the hunt ended before ${firstNamed} could work the cover` : '; the cover was never worked'}.`
      : `${scene}, no bird came to hand.`;
  } else if (tracked && !shortOfQuiet) {
    line = briefSession
      ? `${scene}, no covey showed itself before the session ended; ${actor} worked the cover.`
      : `${scene}, no covey showed itself; ${actor} worked the cover${escaped > 0 ? '' : ' clean'}.`;
  } else if (escaped > 0) {
    line = `${scene}, birds got away without a bird to hand while ${actor} worked the cover.`;
  } else if (hasPoint) {
    const pointActor = pointDog || (pointingSlots.length > 1 ? 'the dogs' : firstNamed);
    line = pointActor
      ? `${scene}, no bird came to hand; ${pointActor} held a point.`
      : `${scene}, no bird came to hand; a point was held.`;
  } else {
    line = `${scene}, no bird came to hand; ${actor} worked the cover${briefSession ? ' before the session ended' : ''}.`;
  }
  const lines = [line];
  if (bracemateLine) lines.push(bracemateLine);
  const pointRef = pointDog || (slots.length <= 1 ? firstNamed : '');
  const windReceiver = slots.length > 1 ? 'the dogs' : firstNamed;
  const next = mistake
    ?? (hasPoint
      ? (pointRef
          ? `${pointRef} found birds; the next step is a point held long enough to walk in.`
          : 'The dogs found birds; the next step is a point held long enough to walk in.')
      : hasWork
        ? (windReceiver
            ? `The next point is the thing to hunt for; work the ${dropName} cover again and give ${windReceiver} the wind.`
            : `The ${dropName} cover is worth another quiet walk when the wind turns.`)
        : (slots.length > 1
            ? `Take the dogs into the ${dropName} cover when the wind turns.`
            : firstNamed
              ? `Take ${firstNamed} into the ${dropName} cover when the wind turns.`
              : `The ${dropName} cover is worth a fresh walk when the wind turns.`));
  return { lines: lines.slice(0, 2), next };
}

/** Start recording shell counts for a hunt. Called once by a renderer that
 * actually observes every shot; a rise without this remains honestly unknown. */
export function trackHuntShots(hunt: HuntState | null | undefined): void {
  if (!hunt) return;
  const observations = hunt.fieldObservations ?? (hunt.fieldObservations = {});
  observations.shotsFired ??= 0;
  // Actual shot/rise tracking starts with an empty rise list. A zero-rise
  // hunt is then known to have shown no covey, while historical/other modes
  // without this init keep `rises` undefined and remain honestly unknown.
  observations.rises ??= [];
}

/** Record one fired shell on the current hunt; no effect when the hunt is absent. */
export function recordHuntShot(hunt: HuntState | null | undefined): void {
  if (!hunt) return;
  const observations = hunt.fieldObservations ?? (hunt.fieldObservations = {});
  observations.shotsFired = (observations.shotsFired ?? 0) + 1;
}

/** Record one actual rise for the field note; called only by the shared simulation. */
export function recordHuntRise(hunt: HuntState, rise: FieldRiseObservation): void {
  const observations = hunt.fieldObservations ?? (hunt.fieldObservations = {});
  const rises = observations.rises ?? (observations.rises = []);
  // A normal hunt has at most a few dozen rises; this guard keeps malformed or
  // repeated direct calls from growing a save-time structure without bound.
  if (rises.length < 64) rises.push({ ...rise, pos: { ...rise.pos } });
}

/** Join the lines for compact storage in a journal entry. */
export function fieldStoryText(story: FieldStory): string {
  return story.lines.join(' ');
}
