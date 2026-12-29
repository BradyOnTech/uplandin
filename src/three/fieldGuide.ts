import type { DogGait, DogScentStage, DogState } from '../game/dog';
import type { StorageLike } from '../game/career';
import { fieldSearchGuidance, flusherGuidance, longCastPointGuidance, pheasantPointGuidance, POINT_SLOW_M, postRiseSearchGuidance, trackingApproachGuidance } from './dogLocator';

export const FIELD_GUIDE_KEY = 'uplandin.3d.field-guide.v1';
/** Beyond this range (m) a pointing dog is small enough to be worth a closer look. */
const LOOK_TIP_RANGE_M = 20;
/** Teach shooting only when the dog's work is close enough to read and shoot. */
const SHOOT_TEACH_RANGE_M = 24;
/** A quiet spell is a searching dog with no point, fall or shot in progress. */
const QUIET_DELAY_S = 2;
/** Show the public-trail idea long enough to read before a pending Look lesson may preempt it. */
const TRAIL_MIN_SHOW_S = 2;
/** Following the public trail this far while the dog searches demonstrates it. */
const TRAIL_NEAR_M = 2.5;
const TRAIL_DEMO_M = 4;
/** A follow-up search idea belongs to the few seconds after that flight only. */
const FOLLOWUP_S = 20;
const STILL_OR_READY: readonly DogState[] = ['heel', 'quartering', 'whoa', 'marking', 'recalled'];

export type GuideInput = 'desktop' | 'drag-look' | 'touch';
export interface FieldGuideProgress { disabled: boolean; learned: string[]; shown: string[] }

/** The observable inputs that can change which coaching line is valid. The HUD
 * uses this to retire a line immediately on the frame its state ends, rather
 * than waiting for the guide's throttled update. Hidden Bell states normalize
 * to the same search context so a hidden point never flickers a Bell line. */
export interface GuideContextInput {
  areaId: string;
  rise: boolean;
  mounted: boolean;
  reloading: boolean;
  shells: number;
  marked: boolean;
  retrieved: number;
  tier: number;
  touch?: boolean;
  dog: { state: DogState; carrying: boolean; scentStage: DogScentStage; waitingForHandler: boolean;
    searchAreaChecked: boolean; allAtHeel: boolean } | null;
}
export function guideContextKey(i: GuideContextInput): string {
  let state = i.dog?.state ?? 'quartering';
  if (i.tier < 2 && state === 'tracking') state = 'quartering';
  if (i.tier < 1 && state === 'pointing') state = 'quartering';
  const fullLocator = i.tier >= 2;
  return [
    i.areaId, i.tier, i.touch ? 1 : 0, i.rise ? 1 : 0, i.mounted ? 1 : 0,
    i.reloading ? 1 : 0, i.shells > 0 ? 1 : 0, i.marked ? 1 : 0, i.retrieved,
    state, fullLocator && i.dog?.carrying ? 1 : 0,
    fullLocator ? i.dog?.scentStage ?? 'none' : '',
    fullLocator && i.dog?.waitingForHandler ? 1 : 0,
    i.dog?.searchAreaChecked ? 1 : 0, i.dog?.allAtHeel ? 1 : 0,
  ].join('|');
}
export interface FieldGuideSnapshot {
  active: boolean; input: GuideInput; areaId: string;
  x: number; z: number; yaw: number; pitch: number;
  rise: boolean; mounted: boolean; gunId: string; shells: number; reloading: boolean; retrieved: number;
  /** The hunter is holding look closer. */
  looking?: boolean;
  /** Real call name when this hunt has one. */
  dogName?: string;
  /** The hunter is sprinting, which is not a deliberate walk-in. */
  running?: boolean;
  /** 0 bell, 1 beeper, 2 GPS, 3 GPS + map. Missing behaves as the default Guided kit. */
  trackingTier?: number;
  /** Distance in metres to the nearest authored public trail, when known. */
  trailM?: number;
  /** A watched fall is marked and still held in memory. */
  marked?: boolean;
  dog: { state: DogState; gait?: DogGait; scentStage: DogScentStage; rangeM: number; heading: number; carrying: boolean;
    allAtHeel: boolean; searchAreaChecked: boolean; waitingForHandler: boolean; flusher?: boolean };
  /** The flushing dog sitting ready by this point, by name. */
  sendIn?: string | null;
}

interface Candidate { key: string; text: string; retire?: boolean }

/** `shown` keeps keys retired by older builds and consumed post-flight ideas. */
const fresh = (): FieldGuideProgress => ({ disabled: false, learned: [], shown: [] });
const cleanKeys = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.filter((key): key is string => typeof key === 'string'
    && /^(move|cast|trail|shoot|reload|heel|retrieve|mark|search|point|track|close|followup|look)(\/[a-z-]+)?$/.test(key)))].slice(0, 64) : [];
export function readFieldGuide(storage: StorageLike | null): FieldGuideProgress {
  try {
    const saved = JSON.parse(storage?.getItem(FIELD_GUIDE_KEY) ?? 'null');
    return saved && typeof saved === 'object'
      ? { disabled: saved.disabled === true, learned: cleanKeys(saved.learned), shown: cleanKeys(saved.shown) } : fresh();
  } catch { return fresh(); }
}

const clampStep = (dt: number) => Math.max(0, Math.min(.25, Number.isFinite(dt) ? dt : 0));
const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const trimName = (name?: string) => name?.trim() ?? '';
/** A missing name falls back to plain words; a real name is never invented. */
const dogRef = (name: string, capitalised = false): string =>
  name ? (capitalised ? capital(name) : name) : (capitalised ? 'Your dog' : 'your dog');
const withDogName = (text: string, name: string, capitalised = false): string =>
  name ? text.replace(/\byour dog\b/gi, capitalised ? capital(name) : name) : text;

/** A generic first-hunt Look Closer lesson after movement is learned. It
 * conditionally points to reading a frozen dog, never asserts a point or names
 * position/range, and is identical across dog work states. */
const lookLessonCopy = (input: GuideInput, ref: string): string =>
  `${input === 'touch' ? 'Hold Look' : 'Hold G'} to study ${ref}. If the dog freezes on point, walk in slowly.`;

/** Teaching uses visible dog work and actual player actions, never bird positions
 * or predicted hit outcomes. It cannot change simulation or difficulty.
 *
 * One calm line stays up while its moment lasts. Action hints retire for good
 * only after the player demonstrates the action (walk and look, hold G or
 * Look, walk in deliberately, shoot, reload, cast, follow the public trail,
 * handle the mark, take delivery). Situational lines (search, scent, follow-up)
 * are contextual and simply yield when that situation changes. There is no
 * elapsed-time cutoff and no blind 10-second fade. */
export class FieldGuide {
  private progress: FieldGuideProgress;
  private previous: FieldGuideSnapshot | null = null;
  private moveDistance = 0;
  private lookDistance = 0;
  private pointRange: number | null = null;
  private currentKey = '';
  private currentRetire = false;
  private dogHasWorked = false;
  private followupRemaining = 0;
  private quietFor = 0;
  private trailWalk = 0;
  /** Offer the public-trail idea once per hunt; it returns next hunt until learned. */
  private trailOffered = false;
  private trailShownFor = 0;
  constructor(progress = fresh()) { this.progress = { ...progress, learned: [...progress.learned], shown: [...progress.shown] }; }
  snapshot(): FieldGuideProgress { return { ...this.progress, learned: [...this.progress.learned], shown: [...this.progress.shown] }; }
  setEnabled(enabled: boolean): void { this.progress.disabled = !enabled; }
  suspend(): void {
    this.previous = null;
    this.followupRemaining = 0;
    this.quietFor = 0;
    this.trailWalk = 0;
    this.trailShownFor = 0;
    this.moveDistance = this.lookDistance = 0;
    this.pointRange = null;
  }
  reset(): void {
    this.progress = fresh(); this.previous = null; this.moveDistance = this.lookDistance = 0; this.pointRange = null;
    this.currentKey = ''; this.currentRetire = false; this.dogHasWorked = false;
    this.followupRemaining = 0; this.quietFor = 0; this.trailWalk = 0; this.trailOffered = false; this.trailShownFor = 0;
  }
  private learn(key: string): void {
    if (!this.progress.learned.includes(key)) this.progress.learned = [...this.progress.learned, key].slice(-64);
  }
  private needs(key: string): boolean { return !this.progress.learned.includes(key) && !this.progress.shown.includes(key); }
  private retireCurrent(): void {
    if (this.currentRetire && this.currentKey && !this.progress.learned.includes(this.currentKey)
      && !this.progress.shown.includes(this.currentKey)) this.progress.shown = [...this.progress.shown, this.currentKey].slice(-64);
    this.currentKey = ''; this.currentRetire = false;
  }
  update(s: FieldGuideSnapshot, dt: number): string | null {
    const step = clampStep(dt);
    const p = this.previous;
    this.previous = s;
    if (!s.active) { this.followupRemaining = 0; return null; }

    const sameMoment = !!p?.active && p.areaId === s.areaId;
    const sameInput = !!p?.active && p.input === s.input && sameMoment;
    const rawMove = sameMoment ? Math.hypot(s.x - p!.x, s.z - p!.z) : 0;
    const moved = rawMove > 0 ? rawMove : 0;
    const name = trimName(s.dogName);
    const ref = dogRef(name);
    const refCap = dogRef(name, true);
    const tier = s.trackingTier ?? 3;
    const touch = s.input === 'touch';

    // Follow-up advice belongs only to the quiet after a real flight.
    this.followupRemaining = Math.max(0, this.followupRemaining - step);
    if (p?.active && p.areaId === s.areaId && p.rise && !s.rise) this.followupRemaining = FOLLOWUP_S;
    if (s.rise || (p && p.areaId !== s.areaId)
      || (s.dog.state === 'tracking' && tier >= 2)
      || (s.dog.state === 'pointing' && tier >= 1)
      || s.dog.state === 'retrieving' || s.dog.state === 'seeking' || s.dog.allAtHeel
      || s.dog.searchAreaChecked || s.marked) this.followupRemaining = 0;

    const dogHadWorked = this.dogHasWorked;
    if (s.dog.state !== 'heel' && s.dog.state !== 'recalled') this.dogHasWorked = true;

    // Demonstrated movement is walking plus looking on the same input.
    if (sameInput) {
      this.moveDistance += Math.min(1, rawMove);
      this.lookDistance += Math.abs(wrapAngle(s.yaw - p!.yaw)) + Math.abs(s.pitch - p!.pitch);
      if (this.moveDistance >= 2 && this.lookDistance >= .12) this.learn(`move/${s.input}`);
    } else {
      this.moveDistance = this.lookDistance = 0;
      this.trailWalk = 0;
      this.pointRange = null;
    }

    // Demonstrated actions, from observable state changes only.
    if (sameMoment && p) {
      if ((p.dog.state === 'heel' || p.dog.state === 'recalled') && !['heel', 'recalled'].includes(s.dog.state)) {
        this.learn(`cast/${s.input}`);
      }
      if (p.gunId === s.gunId && sameInput) {
        if (s.shells < p.shells) this.learn(`shoot/${s.input}`);
        if (s.shells > p.shells && p.reloading) this.learn(`reload/${s.input}`);
      }
      if (p.dog.allAtHeel && !p.dog.searchAreaChecked && dogHadWorked && s.dog.state === 'quartering') this.learn('heel');
      if (s.retrieved > p.retrieved) this.learn('retrieve');
      if (p.marked && s.marked && STILL_OR_READY.includes(p.dog.state)
        && (s.dog.state === 'tracking' || s.dog.state === 'seeking')) this.learn(`mark/${s.input}`);
      if (p.marked && !s.marked && (s.retrieved > p.retrieved || s.dog.carrying || s.dog.state === 'tracking'
        || s.dog.state === 'seeking' || s.dog.state === 'retrieving')) this.learn(`mark/${s.input}`);
      // Following the public trail with a searching dog is the demonstration.
      const searching = (s.dog.state === 'quartering' || s.dog.state === 'tracking')
        && (p.dog.state === 'quartering' || p.dog.state === 'tracking') && !s.rise && !s.mounted;
      if (s.trailM !== undefined && p.trailM !== undefined && searching && rawMove > 0 && rawMove <= 1.5
        && s.trailM <= TRAIL_NEAR_M && p.trailM <= TRAIL_DEMO_M) this.trailWalk += rawMove;
      else if (s.trailM !== undefined && s.trailM > TRAIL_NEAR_M * 2) this.trailWalk = 0;
      if (this.trailWalk >= TRAIL_DEMO_M) this.learn(`trail/${s.areaId}`);
    }
    if (s.looking) this.learn(`look/${s.input}`);

    // A deliberate walk-in is only readable with GPS range; below tier 2 the
    // hidden distance must not alter or retire displayed point copy.
    if (s.dog.state === 'pointing' && tier >= 2) {
      if (p?.dog.state !== 'pointing' || this.pointRange === null || !sameMoment) this.pointRange = s.dog.rangeM;
      // Only an unhurried approach counts as a deliberate walk-in.
      if (this.pointRange - s.dog.rangeM >= 3 && !s.running) this.learn(`point/${s.areaId}`);
    } else this.pointRange = null;

    // A quiet spell is time searching without a point, fall, shot or hunt-end.
    // A Bell-only collar cannot see a point, so its point still counts as search.
    const quietSearch = (s.dog.state === 'quartering' || (s.dog.state === 'tracking' && tier < 2)
      || (s.dog.state === 'pointing' && tier === 0))
      && !s.rise && !s.mounted && !s.reloading && !s.marked;
    this.quietFor = quietSearch ? this.quietFor + step : 0;

    if (this.progress.disabled) { this.retireCurrent(); return null; }
    // Keep the sight picture clear. Interruptions do not retire the hint.
    if (s.rise || s.mounted || s.reloading) return null;

    const candidates: Candidate[] = [];
    const add = (key: string, text: string, retire = false) => candidates.push({ key, text, retire });
    const markKey = `mark/${s.input}`;
    const trailKey = `trail/${s.areaId}`;
    const lookKey = `look/${s.input}`;
    const pointKey = `point/${s.areaId}`;
    const shootKey = `shoot/${s.input}`;
    const castKey = `cast/${s.input}`;
    const searchKey = `search/${s.areaId}`;
    const freshCoverKey = `search/${s.areaId}-fresh`;
    const moveKey = `move/${s.input}`;
    const lookPending = this.progress.learned.includes(moveKey) && this.needs(lookKey);
    if (this.currentKey === trailKey) this.trailShownFor += step; else this.trailShownFor = 0;

    const addMark = () => {
      if (s.marked && this.needs(markKey)) add(markKey, touch
        ? `Face the mark, then tap Dog ▸ This way to send ${ref}.`
        : `Face the mark, then press C to cast ${ref} to it.`);
    };
    const addQuietSearch = () => {
      addMark();
      const searching = s.dog.state === 'quartering'
        || (s.dog.state === 'pointing' && tier === 0)
        || (s.dog.state === 'tracking' && tier < 2);
      const followup = this.followupRemaining > 0 && searching ? postRiseSearchGuidance(s.areaId) : null;
      if (followup) add(`followup/${s.areaId}`, followup, true);
      const trailSticky = this.currentKey === trailKey && (!lookPending || this.trailShownFor < TRAIL_MIN_SHOW_S);
      const trailOffer = !this.trailOffered && this.quietFor >= QUIET_DELAY_S - 1e-6;
      if (this.needs(trailKey) && (trailSticky || trailOffer)) {
        const steppingOnTrail = s.trailM !== undefined && s.trailM <= TRAIL_NEAR_M && rawMove > .02;
        if (this.currentKey === trailKey || !steppingOnTrail) add(trailKey,
          `On quiet spells, follow the public trail and let ${ref} work the cover.`);
      }
      add(moveKey, touch ? `Drag left to walk and drag right to look. Let ${ref} search.`
        : s.input === 'drag-look' ? `WASD walks. Drag to look. Let ${ref} search.`
          : `WASD walks. Move the mouse to look. Let ${ref} search.`);
      // After movement is learned, teach the other half of reading the dog:
      // Look Closer. Mark, follow-up, trail and movement cues stay ahead of
      // it; the trail cue yields after a readable turn while Look is pending,
      // and Look holds the quiet-search fallback until Look is demonstrated.
      if (this.progress.learned.includes(moveKey) && this.needs(lookKey)) add(lookKey, lookLessonCopy(s.input, ref));
      add(searchKey, withDogName(fieldSearchGuidance(s.areaId), name));
    };

    if (s.dog.state === 'pointing' && tier === 1) {
      // Beeper says "on point" and nothing else: every line here must stay
      // identical across dog distance and heading, never naming range or a
      // compass direction. Shooting stays a GPS-tier teaching moment.
      if (this.needs(lookKey)) add(lookKey,
        touch ? `Hold Look to study ${ref}.` : `Hold G to look closer at ${ref}.`);
      if (this.needs(pointKey)) add(pointKey, `Walk toward ${ref}. Ease in and let ${ref} hold the point.`);
    } else if (s.dog.state === 'pointing' && tier >= 2) {
      if (s.dog.rangeM >= LOOK_TIP_RANGE_M && this.needs(lookKey)) add(lookKey,
        touch ? `Hold Look to study ${ref}.` : `Hold G to look closer at ${ref}.`);
      if (this.needs(pointKey)) {
        // The status strip already names the property approach; this line
        // teaches the deliberate pace and the dog's cue, never repeating it.
        let walk: string;
        if (s.sendIn && !s.running) walk = `Stand where you can shoot, then ${touch ? 'tap' : 'press E for'} “Send ${s.sendIn} in”.`;
        else if (s.running) walk = s.dog.rangeM < POINT_SLOW_M ? `Ease to a walk. Let ${ref} hold the point.`
          : `Hurry over if you like, but be walking when you reach ${ref}.`;
        else if (s.areaId === 'pheasant-coverts') walk = pheasantPointGuidance(s.dog.rangeM, s.dog.heading);
        else {
          const farAdvice = longCastPointGuidance(s.dog.rangeM, s.areaId);
          walk = farAdvice ?? (s.dog.rangeM > 18
            ? `Walk toward ${ref}. Slow down and let ${ref} hold the point.`
            : `Walk toward ${ref}. Ease in slowly.`);
        }
        add(pointKey, walk);
      }
      if (s.dog.rangeM <= SHOOT_TEACH_RANGE_M && this.needs(shootKey)) add(shootKey, touch
        ? 'Birds will rise. Hold Shotgun, swing ahead, release to fire. Release over Lower to cancel.'
        : s.input === 'drag-look' ? 'Birds will rise. F raises the gun. Drag to swing; Space fires.'
          : 'Birds will rise. Hold right mouse to aim; left clicks fire. Or use F, then Space.');
    } else if ((s.dog.state === 'retrieving' || s.dog.state === 'seeking') && tier >= 2) {
      if (this.needs('retrieve')) add('retrieve', s.dog.carrying
        ? touch
          ? 'Drag down on the right to watch the handoff. No pickup needed.'
          : `Let ${ref} bring the bird to hand. No pickup button is needed.`
        : `${refCap} is hunting the fallen bird. Give ${name || 'it'} time to recover it.`);
    } else if (s.dog.state === 'tracking' && tier >= 2) {
      if (s.dog.flusher) {
        const words = flusherGuidance(s.dog.waitingForHandler).detail;
        add(`track/${s.areaId}`, name ? words.replace(/^The dog/, refCap) : words);
      }
      const cue = trackingApproachGuidance(s.dog.rangeM, s.areaId, s.dog.scentStage, s.dog.waitingForHandler);
      const headline = cue?.headline.toLowerCase();
      if (cue?.closeGap) add(`close/${s.areaId}`, withDogName(cue.detail, name));
      add(`track/${s.areaId}`, s.dog.waitingForHandler
        ? `${refCap} is waiting on scent. Move closer so it can continue.`
        : headline ? `${capital(headline)}.`
          : `${refCap} is working scent. Follow the search and give room.`);
    } else if (s.dog.state === 'quartering' || (s.dog.state === 'tracking' && tier < 2)
      || (s.dog.state === 'pointing' && tier === 0)) {
      addQuietSearch();
    } else if (s.dog.searchAreaChecked && (s.dog.state === 'heel' || s.dog.state === 'recalled')) {
      addMark();
      add(freshCoverKey, `Nearby ground checked. Walk toward fresh cover with ${ref}.`);
    } else if (s.dog.allAtHeel && dogHadWorked) {
      addMark();
      add('heel', touch ? `Tap Dog ▸ Hunt on to send ${ref} hunting.` : `Press Q again to send ${ref} hunting.`);
    } else if (!this.dogHasWorked && (s.dog.state === 'heel' || s.dog.state === 'recalled')) {
      // The opening cast: walking out releases the dog; Q sends an at-heel dog.
      add(castKey, touch ? `Drag left to walk on and cast ${ref}.` : `Walk on, or press Q, to cast ${ref}.`);
    } else {
      addMark();
    }

    // Empty gun outranks everything else on the line until reloading begins,
    // except while a bird is actually coming to hand.
    if (s.shells === 0 && !s.reloading && !(s.dog.state === 'retrieving' && s.dog.carrying)) {
      candidates.unshift({ key: `reload/${s.input}`, text: touch ? 'Tap Reload before the next rise.' : 'Press R to reload before the next rise.' });
    }

    const cue = candidates.find(candidate => this.needs(candidate.key));
    if (!cue) { this.retireCurrent(); return null; }
    if (cue.key !== this.currentKey) this.retireCurrent();
    this.currentKey = cue.key;
    this.currentRetire = !!cue.retire;
    if (cue.key === trailKey) this.trailOffered = true;
    return cue.text;
  }
}
