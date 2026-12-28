import type { ShotTriggerSource } from './shotAssistance';
import type { NearMiss } from './shotPattern';
import type { HitReactionKind } from './hitReactions';

/**
 * The words and timing of trigger/shot feedback. Pure presentation numbers:
 * no simulation state, no DOM, no three.js. GunSystem paints these onto the
 * existing single #shot-callout lane and #hit-marker reticle ticks, so there
 * is no second text layer and no HUD duplication.
 */

export const RAISING_GUN_HINT = 'RAISING GUN';
export const AIM_KEY_HINT = 'F TO AIM · SPACE TO SHOOT';
export const AIM_MOUSE_HINT = 'HOLD RIGHT MOUSE TO AIM · LEFT CLICK TO SHOOT';
export const AIM_PAD_HINT = 'HOLD LT TO AIM · RT TO SHOOT';
export const RELOAD_CUE = 'RELOADING';
export const LOADED_CUE = 'LOADED';

export type ShotFeedbackTone = 'hit' | 'wound' | 'miss' | 'hint' | 'raise' | 'reload' | 'loaded';
export type HitMarkerTone = 'hit' | 'wound' | 'none';

export interface TriggerCue {
  text: string;
  tone: 'hint' | 'raise';
  holdMs: number;
}

export interface TriggerContext {
  aim: boolean;
  mountT: number;
  isReloading: boolean;
  pointerLocked: boolean;
}

/**
 * What a lowered trigger teaches. A pointer-locked left click names the
 * mouse bindings it was actually blocked by; Space/F (and other non-mouse
 * triggers) name the keyboard bindings. Touch has its own hold/release
 * labels, and a mouse click while the pointer is not locked belongs to the
 * lock-acquisition gesture: it must neither fire, mount, nor raise a hint.
 */
export function loweredFireHint(source: ShotTriggerSource, pointerLocked: boolean): string | null {
  if (source === 'touch') return null;
  if (source === 'mouse') return pointerLocked ? AIM_MOUSE_HINT : null;
  if (source === 'pad') return AIM_PAD_HINT;
  return AIM_KEY_HINT;
}

/** Feedback when a trigger is asked for while the gun is down or still rising. */
export function triggerCue(context: TriggerContext, source: ShotTriggerSource): TriggerCue | null {
  if (context.isReloading) return null;
  if (!context.aim) {
    const text = loweredFireHint(source, context.pointerLocked);
    return text ? { text, tone: 'hint', holdMs: AIM_HINT_HOLD_S } : null;
  }
  return context.mountT <= .7 ? { text: RAISING_GUN_HINT, tone: 'raise', holdMs: RAISE_HINT_HOLD_S } : null;
}

export const AIM_HINT_HOLD_S = 1.8;
export const RAISE_HINT_HOLD_S = .95;
export const LOADED_CUE_HOLD_S = .62;

export interface ShotCueInput {
  call: { text: string; tone: 'hit' | 'wound' | 'miss' };
  hit: boolean;
  rangeM?: number;
  nearMiss?: NearMiss | null;
  reaction?: HitReactionKind;
  /** A second shot on an already-hit bird still draws a hit marker. */
  anchored?: boolean;
}

export interface ShotCue {
  text: string;
  tone: 'hit' | 'wound' | 'miss';
  /** How long the call stays up; far and multi-word calls get longer to read. */
  holdMs: number;
  markerTone: HitMarkerTone;
  /** How long the reticle ticks stay; farther hits hold a beat longer. */
  markerMs: number;
  /** True for behind/ahead/over/under calls, not a bare miss. */
  directional: boolean;
  /** A long crossing shot where the callout must outlast the pattern's travel. */
  far: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Turn a resolved shot into legible feedback. Copy stays with shotCall();
 * this adds presentation timing: distance lengthens a call a little so a
 * 45 m bird is not gone before the eye finds the message, wounds and
 * multi-part reactions stay up longer, and a directional miss holds longer
 * than a bare one. The reticle ticks are crisp on hits, amber on wounds and
 * absent on misses; hold times remain bounded so outcomes never pile up.
 */
export function shotCue(input: ShotCueInput): ShotCue {
  const { call, hit, rangeM } = input;
  const range = Number.isFinite(rangeM) ? clamp(rangeM ?? 0, 0, 60) : 0;
  const far = range >= 34;
  const directional = call.tone === 'miss' && !!input.nearMiss && input.nearMiss.margin <= 3;
  const multi = call.text.includes('·') || call.text.includes('TOO CLOSE') || call.text.length > 18;
  let holdMs: number;
  if (call.tone === 'hit') holdMs = multi ? 1420 : 1220;
  else if (call.tone === 'wound') holdMs = 1400;
  else holdMs = directional ? 1220 : 900;
  holdMs += Math.round(clamp((range - 18) * 5, 0, 170));
  if (input.reaction === 'tower' || input.reaction === 'sail') holdMs += 80;
  if (input.anchored) holdMs += 120;
  if (far) holdMs += 40;
  holdMs = Math.round(clamp(holdMs, 850, 1850));
  const markerTone: HitMarkerTone = hit ? (call.tone === 'wound' ? 'wound' : 'hit') : 'none';
  const markerMs = markerTone === 'none' ? 0 : Math.round(clamp((markerTone === 'wound' ? 340 : 270) + range * 2.4, 270, 440));
  return { text: call.text, tone: call.tone, holdMs, markerTone, markerMs, directional, far };
}
