import { WHISTLE_RANGE, type CommandResponse, type Dog, type DogLogKind, type DogState, type HandlerCommandKind } from '../game/dog';
import { dist } from '../game/math';
import type { Vec2 } from '../game/types';

/**
 * Words for the handler: what the dog did with a command, and the moments of
 * dog work worth a glance. Pure text; the HUD decides how long to show it.
 */
const BUSY: Partial<Record<DogState, string>> = {
  pointing: 'is on point', honoring: 'is backing', retrieving: 'is on a retrieve', breaking: 'is chasing',
  tracking: 'is working scent', heel: 'is at heel', recalled: 'is coming in', whoa: 'is stopped', seeking: 'is hunting dead',
  flushing: 'is going in',
};

const COMMAND_WORD: Record<HandlerCommandKind, string> = { whoa: 'Whoa', release: 'Hunt on', cast: 'This way', dead: 'Dead bird', flush: 'Get ’em up' };

/** Live field callout dwell, matching HuntHudSystem's display clock. */
export const DOG_CALLOUT_MS = 2800;
export const MILESTONE_CALLOUT_MS = 4500;

/** Concise unmarked-fall cue and its one actionable prompt. The prompt names
 * both real inputs and the look-ray aim without leaking dog state or position. */
export const UNMARKED_FALL_NOTICE = 'Fall not marked';
export const UNMARKED_FALL_PROMPT = 'Look at the fall · V or Dog ▸ Dead bird';

/** States in which Dog.obey accepts a targeted Dead bird command. Kept beside
 * the live-callout contract so readiness and feedback cannot drift apart. */
const DEAD_BIRD_ACCEPT_STATES: readonly DogState[] = ['quartering', 'tracking', 'heel', 'whoa', 'marking', 'recalled', 'seeking'];

/** True when a real Dead bird command would be accepted right now by this dog. */
export function deadBirdCommandAvailable(
  dog: Pick<Dog, 'state' | 'raptorDuty' | 'pos'>,
  hunterPos: Vec2,
  gearTier: number,
): boolean {
  if (dog.raptorDuty || dog.state === 'retrieving') return false;
  if (!DEAD_BIRD_ACCEPT_STATES.includes(dog.state)) return false;
  const hearing = gearTier >= 3 ? Infinity : WHISTLE_RANGE;
  return dist(dog.pos, hunterPos) <= hearing;
}

function answer(kind: HandlerCommandKind, response: CommandResponse, name: string, state: DogState): string {
  switch (response) {
    case 'stopped': return `${name} stops`;
    case 'steadied': return `${name} steady on point`;
    case 'released': return `${name} hunting`;
    case 'relocating': return `${name} moves in to relocate`;
    case 'cast': return `${name} casts out`;
    case 'sent-in': return `${name} goes in`;
    case 'hunting-dead': return `${name} hunting the fall`;
    case 'out-of-earshot': return `${name} can't hear you · get closer`;
    case 'busy': return kind === 'release' && (state === 'quartering' || state === 'tracking') ? `${name} is already hunting` : `${name} ${BUSY[state] ?? 'is busy'}`;
  }
}

/** One line for a command given to one dog or a brace. */
export function dogCommandFeedback(kind: HandlerCommandKind, responses: readonly CommandResponse[], states: readonly DogState[], names: readonly string[], addressed?: string): string {
  const parts = responses.map((response, i) => answer(kind, response, names[i] ?? 'Dog', states[i] ?? 'quartering'));
  // A brace answering alike reads as one sentence.
  const same = responses.every(response => response === responses[0]) && responses.length > 1 && responses[0] !== 'busy';
  const body = same ? answer(kind, responses[0], names.join(' and '), states[0] ?? 'quartering').replace(/ stops$/, ' stop')
    .replace(/ casts out$/, ' cast out').replace(/ moves in/, ' move in') : parts.join(' · ');
  if (!addressed) return `${COMMAND_WORD[kind]} · ${body}`;
  // The one dog is named in the command, so its answer need not say it again.
  return `${COMMAND_WORD[kind]}, ${addressed} · ${body.startsWith(`${addressed} `) ? body.slice(addressed.length + 1) : body}`;
}

/** The dog-work moments worth telling the handler about, or null. */
export function dogNoteFeedback(kind: DogLogKind, name: string): string | null {
  switch (kind) {
    case 'relocated': return `${name} relocated · on point again`;
    case 'unproductive': return `The bird slipped away from ${name}`;
    case 'creep': return `${name} is creeping in · whoa to steady`;
    case 'bump': return `${name} bumped a bird`;
    case 'dead-found': return `${name} found the bird`;
    case 'dead-lost': return `${name} couldn't find the bird · send it with Dead bird`;
    default: return null;
  }
}

/**
 * Structured provenance for live callouts. Kept beside the event's human copy
 * so HUD gating never has to guess meaning from prose. Events without metadata
 * are player-visible action/safety cues (gun safety, limits, marks, fall
 * warnings, the last-season send-off) and stay visible for every kit.
 */
export type DogFeedbackMeta =
  /** `to` names the one dog of a brace it was given to: the handler's own words, so every kit shows it. */
  | { kind: 'command'; command: HandlerCommandKind; responses: readonly CommandResponse[]; states: readonly DogState[]; to?: string }
  | { kind: 'note'; note: DogLogKind }
  | { kind: 'milestone'; milestone: 'first-point' }
  | { kind: 'unmarked-fall'; stage: 'notice' | 'ready' };

export interface DogFeedbackEvent extends CustomEvent<string> {
  dogFeedback?: DogFeedbackMeta;
}

/** A Beeper collar only speaks to a finished point, never backing, creeping,
 * recovery or other work. These response shapes are the point-only subset. */
function pointOnlyCommand(meta: Extract<DogFeedbackMeta, { kind: 'command' }>): boolean {
  return meta.responses.length > 0 && meta.responses.every((response, index) =>
    response === 'steadied' || (response === 'busy' && meta.states[index] === 'pointing'));
}

/**
 * What the live field may say for the hunter's current tracking kit.
 *
 * - Bell / no tracking: explicit commands get a neutral acknowledgement with
 *   no dog-state indication; spontaneous work notes and point milestones are
 *   withheld, so timing cannot disclose hidden work. A rejected Dead bird is
 *   still distinguishable from success: "Dead bird · not sent" carries no
 *   dog location, state, distance, named reason, breed or target.
 * - Beeper: point-only command outcomes and the first-point milestone; all
 *   non-point work notes are withheld. Non-point Dead bird rejections still
 *   say "not sent" without naming hidden work.
 * - GPS (tier 2+): every cue as designed.
 *
 * Post-hunt results/journal milestones are outside this live channel and are
 * never filtered here. Undecorated events and unmarked-fall cues stay visible
 * for every kit because they reveal no hidden dog work.
 */
export function dogLiveCallout(meta: DogFeedbackMeta | undefined, detail: string, tier: number): string | null {
  if (!meta) return detail;
  if (meta.kind === 'unmarked-fall') return detail;
  if (meta.kind === 'milestone') return tier >= 1 ? detail : null;
  if (meta.kind === 'note') return tier >= 2 ? detail : null;
  if (tier >= 2) return detail;
  if (tier === 1 && pointOnlyCommand(meta)) return detail;
  if (meta.kind === 'command' && meta.command === 'dead'
    && !meta.responses.some(response => response === 'hunting-dead')) {
    return `${COMMAND_WORD.dead}${meta.to ? `, ${meta.to}` : ''} · not sent`;
  }
  return `${COMMAND_WORD[meta.command]}${meta.to ? `, ${meta.to}` : ''}`;
}
