import { getArea, isOfferedArea, type AreaConfig } from './areas';
import { bagCount, bagRuleFor, limitsApply } from './bagLimits';
import { BREEDS, LEVEL_CAP } from './breeds';
import { CONDITIONS, type Condition } from './conditions';
import { isModeledBreed } from './dogCoats';
import { DOG_RANGES, type DogRange } from './dogRange';
import { GUNS } from './guns';
import { ASSIST_PRESETS, TRACKING_ASSISTS, type AssistPreset } from './huntAssists';
import { HUNT_CHALLENGES, type HuntChallenge } from './huntChallenge';
import { huntStreamSeed } from './huntSeed';
import { mulberry32 } from './math';
import type { QuickConfig } from './quick';
import { educatedNerveMult, monthOf, SEASON_WEEKS, type Month } from './season';
import { getSpecies } from './species';
import { createHunt, huntComplete, type HuntState } from './state';
import { HUNT_TIMES, type HuntTime } from './timeOfDay';
import type { Vec2 } from './types';
import type { WindStrength } from './wind';

/**
 * Optional, authored replay cards played through the ordinary Quick Hunt
 * rules. A card is data: ground, entry, hour, weather, wind, dog, gun, kit and
 * hidden cover anchors. It builds through `createHunt` and normal `spawnBirds`
 * — no timed triggers, forced flushes, special bird AI or position markers —
 * and is scored afterwards from the hunt's actual state. Cards never touch
 * the career, Training or saved Quick preferences.
 */
export const SIGNATURE_HUNT_PARAM = 'card';
export const SIGNATURE_HUNT_IDS = ['home-place'] as const;
export type SignatureHuntId = (typeof SIGNATURE_HUNT_IDS)[number];

/** The authored definition. `anchors` are hidden cover placement data. */
export interface SignatureHunt {
  readonly id: SignatureHuntId;
  readonly title: string;
  readonly tagline: string;
  readonly areaId: string;
  readonly dropPointId: string;
  readonly month: Month;
  readonly timeOfDay: HuntTime;
  readonly condition: Condition;
  readonly windStrength: WindStrength;
  readonly challenge: HuntChallenge;
  readonly seed: number;
  readonly breedId: string;
  readonly level: number;
  readonly gunId: string;
  readonly kit: AssistPreset;
  readonly dogRange: DogRange;
  readonly gearTier: number;
  readonly speciesId: string;
  readonly birdCount: number;
  readonly anchors: readonly Vec2[];
}

/** Public card copy and setup facts safe to render; contains no anchors. */
export interface SignatureHuntSummary {
  readonly id: SignatureHuntId;
  readonly title: string;
  readonly tagline: string;
  readonly objective: string;
  readonly areaId: string;
  readonly areaName: string;
  readonly dropPointId: string;
  readonly dropName: string;
  readonly month: Month;
  readonly timeOfDay: HuntTime;
  readonly condition: Condition;
  readonly windStrength: WindStrength;
  readonly breedId: string;
  readonly breedName: string;
  readonly level: number;
  readonly gunId: string;
  readonly gunName: string;
  readonly kit: AssistPreset;
  readonly kitLabel: string;
  readonly dogRange: DogRange;
  readonly gearTier: number;
  readonly speciesId: string;
  readonly limit: number;
}

export type SignatureHuntVerdict = 'in-progress' | 'clean-limit' | 'blemished-limit' | 'short-bag';
export type SignatureHuntBlemish = 'protected-hen' | 'over-limit' | 'lost-bird' | 'unsafe-shot';

/** Evaluation of actual hunt conduct. Only a settled, honest clean limit is `clean`. */
export interface SignatureHuntScore {
  readonly cardId: SignatureHuntId;
  readonly verdict: SignatureHuntVerdict;
  readonly settled: boolean;
  readonly clean: boolean;
  readonly limit: number;
  /** Roosters actually brought to hand (state `retrieved`). */
  readonly retrievedRoosters: number;
  /** Roosters downed, carried or retrieved against the day's limit. */
  readonly baggedRoosters: number;
  readonly hensDowned: number;
  readonly overLimit: number;
  readonly lostBirds: number;
  readonly unsafeShots: number;
  readonly lowShots: number;
  readonly dogInLine: number;
  readonly blemishes: readonly SignatureHuntBlemish[];
}

export const SIGNATURE_HUNT_VERDICT_LABELS: Readonly<Record<SignatureHuntVerdict, string>> = {
  'in-progress': 'In progress',
  'clean-limit': 'Clean limit',
  'blemished-limit': 'Blemished limit',
  'short-bag': 'Short bag',
};

export const SIGNATURE_HUNT_BLEMISH_LABELS: Readonly<Record<SignatureHuntBlemish, string>> = {
  'protected-hen': 'Protected hen downed',
  'over-limit': 'Over the limit',
  'lost-bird': 'Lost bird',
  'unsafe-shot': 'Unsafe shot',
};

const WIND_STRENGTHS: readonly WindStrength[] = ['calm', 'breezy', 'strong'];
const BLEMISH_ORDER: readonly SignatureHuntBlemish[] = ['protected-hen', 'over-limit', 'lost-bird', 'unsafe-shot'];
const CONTROLLED_PARAMS = new Set([
  'area', 'drop', 'breed', 'coat', 'coat2', 'level', 'gun', 'challenge', 'weather', 'wind', 'month',
  'seed', 'tod', 'assists', 'tracking', 'map', 'ring', 'hints', 'range', 'method', 'training',
  'trainingDifficulty', 'trainingCover', 'trainee', 'practice', 'dog', 'installed', 'play', 'card',
]);

/**
 * "The Home Place": one published November morning on Cattail Coverts.
 * Anchors sit in existing cover patches grouped along the walk from West
 * Pothole through the Old Homestead windbreak to South Slough.
 * Seed 3520 normally stocks 20 ringnecks in 13 coveys: 11 roosters, 9 hens,
 * with roosters and hens in every cover group. The 3-rooster limit is the
 * region's existing `bagRuleFor('pheasant-coverts', 'ringneck')` rule.
 */
const HOME_PLACE: SignatureHunt = {
  id: 'home-place',
  title: 'The Home Place',
  tagline: 'Three roosters for the tailgate.',
  areaId: 'pheasant-coverts',
  dropPointId: 'west-track',
  month: 'November',
  timeOfDay: 'morning',
  condition: 'frost',
  windStrength: 'breezy',
  challenge: 'balanced',
  seed: 3520,
  breedId: 'gsp',
  level: 4,
  gunId: 'remington-870',
  kit: 'seasoned',
  dogRange: 'medium',
  gearTier: 1,
  speciesId: 'ringneck',
  birdCount: 20,
  anchors: [
    { x: 105, y: 430 }, { x: 160, y: 332 }, { x: 213, y: 360 }, { x: 242, y: 425 }, // West Pothole edges and dry finger
    { x: 525, y: 438 }, // rough strip between beans and the farmstead
    { x: 530, y: 524 }, { x: 524, y: 580 }, { x: 526, y: 632 }, // Old Homestead windbreak
    { x: 670, y: 552 }, // east windbreak / slough neck
    { x: 582, y: 715 }, { x: 685, y: 716 }, // South Slough shores
    { x: 573, y: 666 }, { x: 573, y: 708 }, { x: 713, y: 672 }, { x: 735, y: 636 }, // slough neck and east shore
  ],
};

function monthWeek(month: Month): number | null {
  const weeks = Array.from({ length: SEASON_WEEKS }, (_, week) => week).filter((week) => monthOf(week) === month);
  return weeks.length > 0 ? weeks[weeks.length >> 1] : null;
}

function insideRect(point: Vec2, rect: { x: number; y: number; w: number; h: number }): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;
}

function validVector(value: unknown): value is Vec2 {
  const point = value as Vec2 | null;
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

/** True only for a currently offered, structurally valid card definition. */
export function validateSignatureHunt(card: SignatureHunt): boolean {
  if (!card || !isSignatureHuntId(card.id) || !isOfferedArea(card.areaId)) return false;
  const area: AreaConfig = getArea(card.areaId);
  if (area.id !== card.areaId || !area.dropPoints.some((drop) => drop.id === card.dropPointId)) return false;
  if (!Array.isArray(card.anchors) || card.anchors.length === 0) return false;
  if (!arrayHasOnly(card.anchors, validVector)) return false;
  if (card.anchors.some((anchor) =>
    !insideRect(anchor, area.world)
    || !area.patches.some((patch) => insideRect(anchor, patch))
    || area.dropPoints.some((drop) => Math.hypot(anchor.x - drop.position.x, anchor.y - drop.position.y) < drop.safetyRadius))) return false;
  if (getSpecies(card.speciesId).id !== card.speciesId || !area.speciesMix.some((entry) => entry.speciesId === card.speciesId)) return false;
  const rule = bagRuleFor(card.areaId, card.speciesId);
  if (!rule || !rule.species.includes(card.speciesId) || !Number.isSafeInteger(rule.limit) || rule.limit < 1) return false;
  if (!BREEDS.some((breed) => breed.id === card.breedId) || !isModeledBreed(card.breedId)) return false;
  if (!Number.isSafeInteger(card.level) || card.level < 1 || card.level > LEVEL_CAP) return false;
  if (!GUNS.some((gun) => gun.id === card.gunId)) return false;
  if (!Object.prototype.hasOwnProperty.call(HUNT_CHALLENGES, card.challenge) || card.challenge === 'loaded') return false;
  if (!CONDITIONS.includes(card.condition) || !HUNT_TIMES.includes(card.timeOfDay) || !WIND_STRENGTHS.includes(card.windStrength)) return false;
  if (monthWeek(card.month) === null) return false;
  if (!Number.isSafeInteger(card.seed) || card.seed < 0 || card.seed > 0xffffffff) return false;
  if (!Number.isSafeInteger(card.birdCount) || card.birdCount < 1) return false;
  if (!Object.prototype.hasOwnProperty.call(ASSIST_PRESETS, card.kit)) return false;
  if (!Number.isSafeInteger(card.gearTier) || card.gearTier < 0 || card.gearTier > 3) return false;
  if (TRACKING_ASSISTS[ASSIST_PRESETS[card.kit].assists.tracking].gearTier !== card.gearTier) return false;
  if (!Object.prototype.hasOwnProperty.call(DOG_RANGES, card.dogRange)) return false;
  return true;
}

function arrayHasOnly<T>(items: readonly unknown[], test: (value: unknown) => value is T): boolean {
  for (const item of items) if (!test(item)) return false;
  return true;
}

const CARDS: Readonly<Record<SignatureHuntId, SignatureHunt>> = { 'home-place': HOME_PLACE };

/** Runtime-safe card id guard for query strings and saved/display data. */
export function isSignatureHuntId(value: unknown): value is SignatureHuntId {
  return typeof value === 'string' && (SIGNATURE_HUNT_IDS as readonly string[]).includes(value);
}

/** The eligible card, or null when its id is unknown or its setup has gone stale. */
export function getSignatureHunt(id: string | null | undefined): SignatureHunt | null {
  if (!isSignatureHuntId(id)) return null;
  const card = CARDS[id];
  return validateSignatureHunt(card) ? card : null;
}

/**
 * Card selection is public URL state only: `?play=quick&card=home-place`.
 * Career, Training, falconry practice and any `method` override make the card
 * ineligible and fall back to their ordinary setup.
 */
export function parseSignatureHuntId(search: string): SignatureHuntId | null {
  const params = new URLSearchParams(search);
  if (params.get('play') !== 'quick') return null;
  if (['method', 'training', 'trainingDifficulty', 'trainingCover', 'trainee', 'practice'].some((key) => params.has(key))) return null;
  const id = params.get(SIGNATURE_HUNT_PARAM);
  return isSignatureHuntId(id) && getSignatureHunt(id) ? id : null;
}

/** The public face of an eligible card; never exposes hidden cover anchors. */
export function signatureHuntSummary(id: string | null | undefined): SignatureHuntSummary | null {
  const card = getSignatureHunt(id);
  if (!card) return null;
  const area = getArea(card.areaId);
  const drop = area.dropPoints.find((candidate) => candidate.id === card.dropPointId)!;
  const rule = bagRuleFor(card.areaId, card.speciesId)!;
  const breed = BREEDS.find((candidate) => candidate.id === card.breedId)!;
  const gun = GUNS.find((candidate) => candidate.id === card.gunId)!;
  return {
    id: card.id,
    title: card.title,
    tagline: card.tagline,
    objective: `Bring ${rule.limit} roosters to hand for a clean limit: no hens, nothing over the limit, nothing lost, no unsafe shots.`,
    areaId: card.areaId,
    areaName: area.name,
    dropPointId: card.dropPointId,
    dropName: drop.name,
    month: card.month,
    timeOfDay: card.timeOfDay,
    condition: card.condition,
    windStrength: card.windStrength,
    breedId: card.breedId,
    breedName: breed.name,
    level: card.level,
    gunId: card.gunId,
    gunName: gun.name,
    kit: card.kit,
    kitLabel: ASSIST_PRESETS[card.kit].label,
    dogRange: card.dogRange,
    gearTier: card.gearTier,
    speciesId: card.speciesId,
    limit: rule.limit,
  };
}

function cardQuery(card: SignatureHunt): URLSearchParams {
  return new URLSearchParams({
    play: 'quick',
    card: card.id,
    seed: String(card.seed),
    tod: card.timeOfDay,
    assists: card.kit,
    range: card.dogRange,
  });
}

/** Canonical public launch query for a card, pinned to seed, light and kit. */
export function signatureHuntQuery(id: string | null | undefined): string | null {
  const card = getSignatureHunt(id);
  return card ? cardQuery(card).toString() : null;
}

/**
 * Canonicalise a card URL before boot reads raw `tod`, `assists` or `seed`
 * parameters. Overrides that would change the card's fixed setup are dropped;
 * presentation/device choices (`quality`, `controls`, `look`, …) are kept.
 */
export function canonicalSignatureHuntUrl(href: string): URL | null {
  let url: URL;
  try { url = new URL(href); } catch { return null; }
  const card = getSignatureHunt(parseSignatureHuntId(url.search));
  if (!card) return null;
  const kept: [string, string][] = [];
  for (const [key, value] of url.searchParams) if (!CONTROLLED_PARAMS.has(key)) kept.push([key, value]);
  const next = new URL(url.href);
  next.search = '';
  for (const [key, value] of cardQuery(card)) next.searchParams.append(key, value);
  for (const [key, value] of kept) next.searchParams.append(key, value);
  return next;
}

/** The fixed Quick Hunt setup of a card; never written to saved Quick settings. */
export function signatureHuntQuickConfig(card: SignatureHunt): QuickConfig {
  return {
    huntingMethod: 'shotgun',
    breedId: card.breedId,
    level: card.level,
    areaId: card.areaId,
    wind: card.windStrength,
    gunId: card.gunId,
    gearTier: card.gearTier,
    breed2Id: 'none',
    weather: card.condition,
  };
}

function dropSalt(dropPointId: string): number {
  if (dropPointId === 'west-track') return 0x4a9f;
  if (dropPointId === 'south-gate') return 0x17c3;
  return [...dropPointId].reduce((hash, character) => Math.imul(hash ^ character.charCodeAt(0), 0x01000193) >>> 0, 0x811c9dc5) & 0xffff;
}

function windAngle(card: SignatureHunt): number {
  return mulberry32(huntStreamSeed(card.seed, 0xe071))() * Math.PI * 2;
}

/**
 * Build the card's hunt with the ordinary `createHunt`/`spawnBirds` rules.
 * The authored seed drives the wind direction and the normal spawn stream;
 * anchors place coveys in existing cover without touching species sex,
 * temperament, cover behaviour or flight rules.
 */
export function buildSignatureHuntHunt(card: SignatureHunt): HuntState {
  const area = getArea(card.areaId);
  const week = monthWeek(card.month);
  const environmentRng = mulberry32(huntStreamSeed(card.seed, 0xe071));
  const birdRng = mulberry32(huntStreamSeed(card.seed, 0xb17d7d ^ dropSalt(card.dropPointId)));
  const hunt = createHunt(area, environmentRng, {
    dropPointId: card.dropPointId,
    wind: card.windStrength,
    condition: card.condition,
    timeOfDay: card.timeOfDay,
    ...(week === null ? {} : { educatedMult: educatedNerveMult(week) }),
    gunId: card.gunId,
    mix: [{ speciesId: card.speciesId, weight: 1 }],
    birdCount: card.birdCount,
    birdRng,
    coveyAnchors: card.anchors,
    mixedCoveys: true,
  });
  hunt.quick = signatureHuntQuickConfig(card);
  hunt.huntingMethod = 'shotgun';
  return hunt;
}

const validCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const optionalCount = (value: unknown): number | null => value === undefined ? 0 : validCount(value);

/**
 * Score a settled card hunt from what actually happened. The function is pure
 * and re-derives everything on every call, so repeating it cannot duplicate a
 * result. A hunt that is still underway returns `in-progress` with its live
 * counts; only a complete hunt with exactly the limit brought to hand and no
 * blemishes is `clean-limit`.
 */
export function scoreSignatureHunt(cardId: string | null | undefined, hunt: HuntState): SignatureHuntScore | null {
  const card = getSignatureHunt(cardId);
  if (!card || !hunt || !Array.isArray(hunt.birds) || hunt.birds.length !== card.birdCount) return null;
  if (hunt.birds.some((bird) => bird.speciesId !== card.speciesId)) return null;
  if (hunt.areaId !== card.areaId || hunt.dropPointId !== card.dropPointId || hunt.gunId !== card.gunId) return null;
  if (hunt.huntingMethod !== 'shotgun' || hunt.preserve === true || !limitsApply(hunt)) return null;
  if (hunt.condition !== card.condition || hunt.windStrength !== card.windStrength || hunt.timeOfDay !== card.timeOfDay) return null;
  if (!Number.isFinite(hunt.wind) || Math.abs(hunt.wind - windAngle(card)) > 1e-9) return null;
  const quick = hunt.quick;
  if (!quick || quick.breedId !== card.breedId || quick.level !== card.level || quick.areaId !== card.areaId
    || quick.gunId !== card.gunId || quick.gearTier !== card.gearTier || quick.weather !== card.condition
    || quick.wind !== card.windStrength || quick.breed2Id !== 'none' || quick.huntingMethod !== 'shotgun') return null;
  const rule = bagRuleFor(card.areaId, card.speciesId);
  if (!rule) return null;
  const henCounter = validCount(hunt.henDowns);
  const overCounter = optionalCount(hunt.overLimit);
  const lostCounter = optionalCount(hunt.lostBirds);
  if (henCounter === null || overCounter === null || lostCounter === null) return null;
  let lowShots = 0, dogInLine = 0;
  if (hunt.safety !== undefined) {
    if (!hunt.safety || typeof hunt.safety !== 'object') return null;
    const low = validCount(hunt.safety.lowShots), line = validCount(hunt.safety.dogInLine);
    if (low === null || line === null) return null;
    lowShots = low; dogInLine = line;
  }

  const limit = rule.limit;
  const retrievedRoosters = hunt.birds.filter((bird) => bird.speciesId === card.speciesId && bird.sex === 'rooster' && bird.state === 'retrieved').length;
  const baggedRoosters = bagCount(hunt, rule);
  const baggedHens = hunt.birds.filter((bird) => bird.speciesId === card.speciesId && bird.sex === 'hen'
    && (bird.state === 'downed' || bird.state === 'carried' || bird.state === 'retrieved')).length;
  const hensDowned = Math.max(henCounter, baggedHens);
  const overLimit = Math.max(overCounter, Math.max(0, baggedRoosters - limit));
  const markedLost = hunt.birds.filter((bird) => bird.state === 'downed' && bird.lost === true).length;
  const lostBirds = Math.max(lostCounter, markedLost);
  const unsafeShots = lowShots + dogInLine;

  const blemishes = BLEMISH_ORDER.filter((blemish) =>
    (blemish === 'protected-hen' && hensDowned > 0)
    || (blemish === 'over-limit' && overLimit > 0)
    || (blemish === 'lost-bird' && lostBirds > 0)
    || (blemish === 'unsafe-shot' && unsafeShots > 0));
  const settled = huntComplete(hunt);
  const verdict: SignatureHuntVerdict = !settled ? 'in-progress'
    : retrievedRoosters < limit ? 'short-bag'
      : blemishes.length === 0 && retrievedRoosters === limit ? 'clean-limit' : 'blemished-limit';
  return {
    cardId: card.id,
    verdict,
    settled,
    clean: verdict === 'clean-limit',
    limit,
    retrievedRoosters,
    baggedRoosters,
    hensDowned,
    overLimit,
    lostBirds,
    unsafeShots,
    lowShots,
    dogInLine,
    blemishes,
  };
}
