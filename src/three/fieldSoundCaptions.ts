import type { DogGait, DogState } from '../game/dog';
import { dogCollarMode, type DogCollarCue } from './dogCollarAudio';

/**
 * Sound-off captions for the cues a hearing player gets from the dog collar
 * and the handoff. Rules only: the live HUD paints the returned line in the
 * same unobtrusive caption slot. Captions carry exactly the audible cue and
 * never add hidden-bird or tracking information:
 *
 * - Plain Bell (and any non-beeper stop): the bell stopping, for every still
 *   state, so a point cannot be inferred from when the caption appears.
 * - Beeper (tier 1+): qualified by gear, once when the dog settles on point.
 * - Handoff: the carrying dog giving up a bird that is actually retrieved.
 *
 * A ringing/quiet debounce and a short cooldown stop start-stop chatter from
 * spamming the line. No caption runs while sound is audible.
 */

export interface SoundCaptionInput {
  soundOff: boolean;
  tier: number;
  dogState: DogState;
  dogGait: DogGait;
  /** Real call name when the hunt has one. Never invented here. */
  dogName?: string;
  rise: boolean;
  mounted: boolean;
  /** The dog is bringing a bird to hand; keep the moment for the handoff. */
  handoff?: boolean;
  retrieved: number;
  carryingBirdId: number | null;
}

type CaptionTone = 'bell' | 'beeper' | 'handoff';

interface ActiveCaption {
  tone: CaptionTone;
  text: string;
  remaining: number;
  priority: number;
}

const BELL_RING_MIN_S = .2;
const BELL_STOP_SETTLE_S = .24;
const BELL_COOLDOWN_S = 1.6;
const HOLD_S: Record<CaptionTone, number> = { bell: 2.2, beeper: 2.8, handoff: 2.6 };
// A fresh point may take over after a delivered bird; nothing else displaces handoff.
const PRIORITY: Record<CaptionTone, number> = { bell: 1, beeper: 3, handoff: 3 };
const MAX_STEP_S = .25;

const nameOf = (input: { dogName?: string }): string => (input.dogName ?? '').trim();
const possessive = (name: string): string => /s$/i.test(name) ? `${name}'` : `${name}'s`;

export function soundCaptionCopy(tone: CaptionTone, input: { dogName?: string; retrieved: number }, previousRetrieved = input.retrieved): string {
  const name = nameOf(input);
  if (tone === 'bell') return name ? `${possessive(name)} bell stopped.` : 'Bell stopped.';
  if (tone === 'beeper') return name ? `Beeper · ${name} is on point.` : 'Beeper · on point.';
  const delivered = Math.max(1, Math.round(input.retrieved - previousRetrieved));
  if (delivered > 1) return `${delivered} birds brought to hand.`;
  return name ? `${name} brought the bird to hand.` : 'Bird brought to hand.';
}

export class SoundCaptionTracker {
  private previous: { carryingBirdId: number | null; retrieved: number } | null = null;
  private mode: DogCollarCue | null = null;
  private bellActiveFor = 0;
  private bellQuietFor = 0;
  private bellStopped = false;
  private bellCooldownUntil = 0;
  private beeperActive = false;
  private time = 0;
  private active: ActiveCaption | null = null;

  /** Forget prior state across pause/input reset so nothing fires stale. */
  clear(): void {
    this.previous = null;
    this.mode = null;
    this.bellActiveFor = 0;
    this.bellQuietFor = 0;
    this.bellStopped = false;
    this.bellCooldownUntil = 0;
    this.beeperActive = false;
    this.time = 0;
    this.active = null;
  }

  current(): string | null { return this.active?.text ?? null; }
  tone(): CaptionTone | null { return this.active?.tone ?? null; }

  update(input: SoundCaptionInput, dt: number): string | null {
    const step = Math.max(0, Math.min(MAX_STEP_S, Number.isFinite(dt) ? dt : 0));
    if (!input.soundOff) {
      this.clear();
      return null;
    }
    this.time += step;
    if (this.active) {
      this.active.remaining -= step;
      if (this.active.remaining <= 0) this.active = null;
    }
    const emit = (tone: CaptionTone, text: string): boolean => {
      const priority = PRIORITY[tone];
      if (this.active && this.active.priority > priority) return false;
      this.active = { tone, text, remaining: HOLD_S[tone], priority };
      return true;
    };

    const previous = this.previous;
    this.previous = { carryingBirdId: input.carryingBirdId, retrieved: input.retrieved };
    if (!previous) {
      // Seed silently: turning sound off in the middle of a point or after a
      // finished delivery must not replay an old cue.
      this.mode = dogCollarMode(input.dogState, input.dogGait, input.tier, true);
      this.beeperActive = this.mode === 'beeper';
      this.bellActiveFor = this.mode === 'bell' ? BELL_RING_MIN_S : 0;
      this.bellQuietFor = 0;
      return this.current();
    }

    // A real take: the carried bird is gone and actually became retrieved.
    const delivered = previous.carryingBirdId !== null && input.carryingBirdId === null
      && input.retrieved > previous.retrieved;
    if (delivered) {
      emit('handoff', soundCaptionCopy('handoff', input, previous.retrieved));
    } else if (input.handoff) {
      // The carry to hand is its own one-line moment: drop a lingering collar
      // line so it can never sit over or contradict the arriving-dog status.
      this.active = null;
    }

    const mode = dogCollarMode(input.dogState, input.dogGait, input.tier, true);
    const canLocate = !input.rise && !input.mounted && !input.handoff;
    if (mode === 'bell') {
      this.bellActiveFor += step;
      this.bellQuietFor = 0;
      this.bellStopped = false;
      this.beeperActive = false;
    } else if (mode === 'beeper') {
      // The movement bell is silent on a point; the qualified locate tone
      // takes over. One caption per point, never once per repeat beep.
      this.bellActiveFor = 0;
      this.bellQuietFor = 0;
      if (!this.beeperActive) {
        // A fresh point after a delivery is timely: it may replace the handoff
        // caption rather than being swallowed until the next point.
        this.beeperActive = !canLocate || emit('beeper', soundCaptionCopy('beeper', input));
      }
    } else {
      this.beeperActive = false;
      if (this.bellActiveFor > 0) {
        this.bellQuietFor += step;
        if (this.bellQuietFor >= BELL_STOP_SETTLE_S) {
          const rang = this.bellActiveFor >= BELL_RING_MIN_S;
          const ready = !this.bellStopped && this.time >= this.bellCooldownUntil;
          this.bellActiveFor = 0;
          this.bellQuietFor = 0;
          if (rang && ready) {
            this.bellStopped = true;
            this.bellCooldownUntil = this.time + BELL_COOLDOWN_S;
            // Generic for every still state, including plain-Bell points:
            // silence alone never names why the dog stopped.
            if (canLocate) emit('bell', soundCaptionCopy('bell', input));
          }
        }
      }
    }
    this.mode = mode;
    return this.current();
  }
}
