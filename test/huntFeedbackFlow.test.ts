import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDogToKennel, CAREER_KEY, emptyCareer, setHomeRegion, type StorageLike } from '../src/game/career';
import { LandscapeModel } from '../src/game/landscape';
import { parseDropPointId, resolveThreeHuntArea } from '../src/game/gameplayMode';
import { Hunt3DSystem } from '../src/three/subsystems/hunt3d';
import { HuntHudSystem } from '../src/three/subsystems/huntHud';
import { huntAssists, setHuntAssists } from '../src/three/assistsRuntime';
import type { Ctx } from '../src/three/engine';

afterEach(() => {
  vi.unstubAllGlobals();
  setHuntAssists({ ...huntAssists(), hints: true });
});

const memory = (entries: Record<string, string> = {}): StorageLike & { data: Record<string, string> } => ({
  data: entries, getItem(key) { return this.data[key] ?? null; }, setItem(key, value) { this.data[key] = value; },
});

function calloutElement() {
  return { textContent: '', hidden: true, classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() } };
}

/** Real Hunt3DSystem event flow: career pup recordEvents -> EventTarget -> HuntHudSystem. */
function createFlow(tier: number) {
  const { career } = addDogToKennel(setHomeRegion(emptyCareer(), 'southern-plains'), 'Millie', 'gsp');
  vi.stubGlobal('localStorage', memory({ [CAREER_KEY]: JSON.stringify({ ...career, date: { season: 1, week: 10 } }) }));
  vi.stubGlobal('location', { search: '?play=career&area=quail-fields&seed=1184004868' });
  const events = new EventTarget();
  const ctx = {
    camera: { position: { x: 0, z: 40 }, rotation: { y: Math.PI } }, events,
  } as unknown as Ctx;
  const player = { isRunning: () => false, consumeRecall: () => false, setHuntHeading: () => undefined };
  (ctx as unknown as { get: (id: string) => unknown }).get = id => id === 'player' ? player : { isRiseActive: () => false };
  const hunt = new Hunt3DSystem(new LandscapeModel(resolveThreeHuntArea(location.search), parseDropPointId(location.search)));
  hunt.init(ctx);
  (hunt as unknown as { gearTier: number }).gearTier = tier;
  const callout = calloutElement();
  const hud = new HuntHudSystem();
  Object.assign(hud, {
    hunt, dogCallout: callout, frozen: false, fieldTime: 0, milestoneHeld: 0, calloutTier: null,
  });
  (hud as unknown as { bindCalloutEvents(events: EventTarget): void }).bindCalloutEvents(events);
  const record = hunt as unknown as { recordEvents(events: unknown[]): void };
  return { hunt, events, callout, hud, record };
}

describe('live dog feedback flow follows the tracking kit', () => {
  it('gates real first-point and command feedback, clears stale callouts, and keeps safety cues', () => {
    setHuntAssists({ ...huntAssists(), hints: false });
    const bell = createFlow(0);
    // Real dog-pointed -> hunt-milestone: hidden for Bell so its timing cannot leak.
    bell.record.recordEvents([{ type: 'dog-pointed', dogIndex: 0 }]);
    expect(bell.callout.hidden).toBe(true);
    expect(bell.callout.textContent).toBe('');
    // Real busy command while pointing: Bell gets only a neutral acknowledgement.
    bell.hunt.dog(0).state = 'pointing';
    bell.record.recordEvents([{ type: 'command', kind: 'release', responses: ['busy'], dogs: [0] }]);
    expect(bell.callout.hidden).toBe(false);
    expect(bell.callout.textContent).toBe('Hunt on');
    expect(bell.callout.textContent).not.toContain('point');

    // Switching to GPS lets the same real command flow through with full detail.
    (bell.hunt as unknown as { gearTier: number }).gearTier = 2;
    bell.record.recordEvents([{ type: 'command', kind: 'release', responses: ['busy'], dogs: [0] }]);
    expect(bell.callout.textContent).toBe('Hunt on · Millie is on point');
    // GPS sniffing work shows, then changing to Bell clears the stale callout.
    bell.record.recordEvents([{ type: 'dog-note', dogIndex: 0, kind: 'creep' }]);
    expect(bell.callout.textContent).toBe('Millie is creeping in · whoa to steady');
    (bell.hunt as unknown as { gearTier: number }).gearTier = 0;
    bell.record.recordEvents([{ type: 'dog-note', dogIndex: 0, kind: 'bump' }]);
    expect(bell.callout.hidden).toBe(true);
    expect(bell.callout.textContent).toBe('');

    const beeper = createFlow(1);
    // Beeper hears the point-only first-point milestone and point command.
    beeper.record.recordEvents([{ type: 'dog-pointed', dogIndex: 0 }]);
    expect(beeper.callout.hidden).toBe(false);
    expect(beeper.callout.textContent).toBe("Millie's first point");
    (beeper.hud as unknown as { fieldTime: number }).fieldTime = 10;
    beeper.callout.hidden = true;
    beeper.hunt.dog(0).state = 'pointing';
    beeper.record.recordEvents([{ type: 'command', kind: 'whoa', responses: ['busy'], dogs: [0] }]);
    expect(beeper.callout.textContent).toBe('Whoa · Millie is on point');
    // Backing is not point presence: neutral acknowledgement, never the leak.
    beeper.hunt.dog(0).state = 'honoring';
    beeper.record.recordEvents([{ type: 'command', kind: 'whoa', responses: ['busy'], dogs: [0] }]);
    expect(beeper.callout.textContent).toBe('Whoa');
    expect(beeper.callout.textContent).not.toContain('backing');
    // Spontaneous non-point work stays hidden for Beeper.
    beeper.callout.hidden = true;
    beeper.record.recordEvents([{ type: 'dog-note', dogIndex: 0, kind: 'creep' }]);
    expect(beeper.callout.hidden).toBe(true);

    // Undecorated action/safety feedback is not filtered by gear.
    beeper.events.dispatchEvent(new CustomEvent('dog-feedback', { detail: 'Low shot · let the bird clear the cover' }));
    expect(beeper.callout.textContent).toBe('Low shot · let the bird clear the cover');
  });
});
