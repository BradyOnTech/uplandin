import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createHunt } from '../src/game/state';
import { getArea } from '../src/game/areas';
import { HuntHudSystem } from '../src/three/subsystems/huntHud';
import { huntAssists, setHuntAssists } from '../src/three/assistsRuntime';
import { UNMARKED_FALL_NOTICE, UNMARKED_FALL_PROMPT, type DogFeedbackEvent, type DogFeedbackMeta } from '../src/three/dogFeedback';
import type { Ctx } from '../src/three/engine';
import type { Dog } from '../src/game/dog';

afterEach(() => {
  vi.unstubAllGlobals();
  setHuntAssists({ ...huntAssists(), hints: true });
});

function element() {
  return { textContent: '', hidden: false, disabled: false, dataset: {} as Record<string, string>,
    style: { transform: '' }, classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() }, setAttribute: vi.fn() };
}

function setup(options: { areaId?: string; tier?: number; touch?: boolean } = {}) {
  vi.stubGlobal('document', {
    getElementById: () => null,
    body: { classList: { contains: (name: string) => options.touch === true && name === 'touch-controls-active' } },
  });
  const state = createHunt(getArea(options.areaId ?? 'quail-fields'), () => .5);
  const dog = { state: 'tracking', pos: { x: 10, y: 0 }, scentStage: 'none', heading: 0, carryingBirdId: null as number | null,
    searchAreaChecked: false, waitingForHandler: false, raptorDuty: null } as unknown as Dog;
  const birds = { riseActive: false, mark: null as null | { mark: { x: number; z: number }; freshness: number },
    isRiseActive: () => birds.riseActive, latestMark: () => birds.mark };
  const gun = { shells: 0, reloading: false, mount: 0, shellsRemaining: () => gun.shells, shellCapacity: () => 3,
    isReloading: () => gun.reloading, mountProgress: () => gun.mount };
  const hunt = {
    areaId: options.areaId ?? 'quail-fields', wind: 0, windStrength: 'BREEZY', doubles: 0,
    dropPoint: () => ({ name: 'South Gate' }),
    dogCount: () => 1, dog: () => dog, huntState: () => state, simToWorld: (x: number, y: number, out: { x: number; z: number }) => Object.assign(out, { x, z: y }),
    truckWorld: (out: { x: number; z: number }) => Object.assign(out, { x: 1, z: 0 }), trackingGearTier: () => options.tier ?? 3,
    riseLabel: () => 'NORTHERN BOBWHITE COVEY RISE',
  };
  const ctx = { camera: new THREE.PerspectiveCamera(), paused: false,
    get: (id: string) => ({ hunt3d: hunt, gun, birds })[id],
  } as unknown as Ctx;
  const keys = ['panel', 'tally', 'phase', 'beacon', 'locator', 'dogDirection', 'dogStatus', 'dogDistance', 'guidance', 'guideLine', 'endButton', 'dogCallout'];
  const nodes = Object.fromEntries(keys.map(key => [key, element()]));
  nodes.endButton.disabled = true;
  nodes.dogCallout.hidden = true;
  const hud = new HuntHudSystem();
  Object.assign(hud, { hunt, gun, birds, player: { isRunning: () => false }, ...nodes });
  return { hud, ctx, dog, state, birds, gun, nodes };
}

describe('live field kit delivery and interrupt presentation', () => {
  it('keeps handoff quiet only near the hunter, then one compact delivery line through the admire beat, then returns the reload cue', () => {
    const s = setup();
    // Carrying far away: normal locator and phase; handoff quiet has not begun.
    s.gun.shells = 0;
    s.dog.state = 'retrieving'; s.dog.carryingBirdId = 7; s.dog.pos.x = 12;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.phase.textContent).toBe('');
    expect(s.nodes.panel.dataset.handoff).toBe('false');
    expect(s.nodes.panel.dataset.delivered).toBe('false');
    expect(s.nodes.dogStatus.textContent).toBe('DOG RETURNING');

    // Presenting within reach: handoff quiet starts.
    s.dog.pos.x = 2.4;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.handoff).toBe('true');
    expect(s.nodes.phase.textContent).toBe('Dog returning with bird');

    // The take: bird retrieved, dog has released it back to search.
    s.dog.state = 'quartering'; s.dog.carryingBirdId = null;
    s.state.birds = [{ id: 1, state: 'retrieved' } as never, { id: 2, state: 'hidden' } as never];
    s.hud.update(s.ctx, .25);
    expect(s.nodes.panel.dataset.handoff).toBe('false');
    expect(s.nodes.panel.dataset.delivered).toBe('true');
    expect(s.nodes.phase.textContent).toBe('Bird brought to hand');
    expect(s.nodes.tally.textContent).toBe('Bag 1 · Down 0 · Shells 0/3');

    // Still the same single delivery moment through lift, admire and stow.
    s.hud.update(s.ctx, 1.35);
    expect(s.nodes.panel.dataset.delivered).toBe('true');
    expect(s.nodes.phase.textContent).toBe('Bird brought to hand');
    s.hud.update(s.ctx, .7);
    expect(s.nodes.panel.dataset.delivered).toBe('true');
    expect(s.nodes.phase.textContent).toBe('Bird brought to hand');

    // Once stow ends the reload cue returns for the hand's return beat.
    s.hud.update(s.ctx, .35);
    expect(s.nodes.panel.dataset.delivered).toBe('false');
    expect(s.nodes.phase.textContent).toBe('Shells 0/3 · R reload');
    expect(s.nodes.tally.textContent).toBe('Bag 1 · Down 0');
  });

  it('leaves one reload instruction and one shell count on desktop whether the guide or status owns it', () => {
    const s = setup();
    s.gun.shells = 0;
    s.state.birds = [{ id: 1, state: 'retrieved' } as never, { id: 2, state: 'hidden' } as never];
    s.hud.update(s.ctx, .2);
    s.hud.update(s.ctx, 2.5);
    expect(s.nodes.panel.dataset.delivered).toBe('false');

    // The visible guide line owns the reload prompt: status stays quiet and
    // the tally keeps the single shell count with the bag and down totals.
    s.nodes.guideLine.hidden = false;
    s.nodes.guideLine.dataset.cue = 'reload';
    s.hud.update(s.ctx, .2);
    expect(s.nodes.phase.textContent).toBe('');
    expect(s.nodes.tally.textContent).toBe('Bag 1 · Down 0 · Shells 0/3');

    // A hidden guide line hands the prompt back to status, and the tally
    // drops its duplicate shell count while keeping Bag and Down.
    s.nodes.guideLine.hidden = true;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.phase.textContent).toBe('Shells 0/3 · R reload');
    expect(s.nodes.tally.textContent).toBe('Bag 1 · Down 0');

    // A visible guide showing some other lesson no longer owns the prompt.
    s.nodes.guideLine.hidden = false;
    delete s.nodes.guideLine.dataset.cue;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.phase.textContent).toBe('Shells 0/3 · R reload');
    expect(s.nodes.tally.textContent).toBe('Bag 1 · Down 0');
  });

  it('keeps one reload instruction and one shell count on compact touch in both ownership states', () => {
    const s = setup({ touch: true });
    s.gun.shells = 0;
    s.state.birds = [{ id: 1, state: 'retrieved' } as never, { id: 2, state: 'hidden' } as never];
    s.hud.update(s.ctx, .2);
    s.hud.update(s.ctx, 2.5);

    // Visible guide line owns the instruction; the phase stays quiet and the
    // compact tally keeps the single readable shell count.
    s.nodes.guideLine.hidden = false;
    s.nodes.guideLine.dataset.cue = 'reload';
    s.hud.update(s.ctx, .2);
    expect(s.nodes.phase.textContent).toBe('');
    expect(s.nodes.tally.textContent).toBe('Bag 1 · Down 0 · Shells 0/3');

    // Guide off/hidden: the visible touch phase carries the status and shell
    // count, so the tally drops the duplicate count.
    s.nodes.guideLine.hidden = true;
    delete s.nodes.guideLine.dataset.cue;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.phase.textContent).toBe('Shells 0/3 · reload');
    expect(s.nodes.tally.textContent).toBe('Bag 1 · Down 0');
  });

  it('keeps higher-priority messages and full aim, rise and reload shell counts', () => {
    const s = setup();
    s.gun.shells = 0;
    s.nodes.guideLine.hidden = false;
    s.nodes.guideLine.dataset.cue = 'reload';
    s.dog.state = 'pointing'; s.dog.pos.x = 8;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.phase.textContent).toBe('Watch the cover');
    expect(s.nodes.tally.textContent).toBe('Bag 0 · Down 0 · Shells 0/3');

    // Aim hides phase and guide by CSS; the tally keeps the shell count even
    // if a stale guide marker is present.
    s.gun.mount = .2;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.alert).toBe('aim');
    expect(s.nodes.tally.textContent).toBe('Bag 0 · Down 0 · Shells 0/3');

    // Rise hides the tally and guide by CSS and keeps the phase line.
    s.gun.mount = 0; s.dog.state = 'quartering'; s.birds.riseActive = true;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.alert).toBe('rise');
    expect(s.nodes.phase.textContent).toBe('Northern bobwhite covey up · 0/3 · R reload');
    expect(s.nodes.tally.textContent).toBe('Bag 0 · Down 0 · Shells 0/3');

    const desktopReload = setup();
    desktopReload.gun.shells = 1; desktopReload.gun.reloading = true;
    desktopReload.hud.update(desktopReload.ctx, .2);
    expect(desktopReload.nodes.phase.textContent).toBe('Reloading · 1/3');
    expect(desktopReload.nodes.tally.textContent).toBe('Bag 0 · Down 0');

    const touchReload = setup({ touch: true });
    touchReload.gun.shells = 1; touchReload.gun.reloading = true;
    touchReload.hud.update(touchReload.ctx, .2);
    expect(touchReload.nodes.phase.textContent).toBe('Reloading · 1/3');
    expect(touchReload.nodes.tally.textContent).toBe('Bag 0 · Down 0');

    // Mounted touch keeps the full tally because CSS hides the phase line.
    const touchMount = setup({ touch: true });
    touchMount.gun.shells = 0; touchMount.gun.mount = .2;
    touchMount.hud.update(touchMount.ctx, .2);
    expect(touchMount.nodes.panel.dataset.alert).toBe('aim');
    expect(touchMount.nodes.phase.textContent).toBe('Shells 0/3 · reload');
    expect(touchMount.nodes.tally.textContent).toBe('Bag 0 · Down 0 · Shells 0/3');
  });

  it('lets a new rise or raised gun permanently supersede delivery, even after dismissal inside the old window', () => {
    const s = setup();
    s.gun.shells = 3;
    s.dog.state = 'quartering';
    s.state.birds = [{ id: 1, state: 'retrieved' } as never, { id: 2, state: 'hidden' } as never];
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.delivered).toBe('true');
    expect(s.nodes.phase.textContent).toBe('Bird brought to hand');
    s.birds.riseActive = true;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.alert).toBe('rise');
    expect(s.nodes.panel.dataset.delivered).toBe('false');
    expect(s.nodes.phase.textContent).toBe('Northern bobwhite covey up · 3/3');
    // Dismiss the rise while the original delivery window would still be open.
    s.birds.riseActive = false;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.alert).toBe('');
    expect(s.nodes.panel.dataset.delivered).toBe('false');
    expect(s.nodes.phase.textContent).toBe('');
    // A raised gun then lowered inside that same old window never resurrects it.
    s.gun.mount = .2;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.alert).toBe('aim');
    expect(s.nodes.panel.dataset.delivered).toBe('false');
    s.gun.mount = 0;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.alert).toBe('');
    expect(s.nodes.panel.dataset.delivered).toBe('false');
    expect(s.nodes.phase.textContent).toBe('');
  });

  it('lets new observable work win during delivery while Bell never reveals a hidden point', () => {
    const deal = (s: ReturnType<typeof setup>) => {
      s.gun.shells = 3;
      s.dog.state = 'quartering';
      s.state.birds = [{ id: 1, state: 'retrieved' } as never, { id: 2, state: 'hidden' } as never];
      s.hud.update(s.ctx, .2);
      expect(s.nodes.panel.dataset.delivered).toBe('true');
      expect(s.nodes.phase.textContent).toBe('Bird brought to hand');
    };
    const beeper = setup({ tier: 1 });
    deal(beeper);
    beeper.dog.state = 'pointing'; beeper.dog.pos.x = 5;
    beeper.hud.update(beeper.ctx, .2);
    expect(beeper.nodes.panel.dataset.delivered).toBe('false');
    expect(beeper.nodes.phase.textContent).toBe('');
    expect(beeper.nodes.locator.hidden).toBe(false);
    beeper.dog.state = 'quartering';
    beeper.hud.update(beeper.ctx, .2);
    expect(beeper.nodes.panel.dataset.delivered).toBe('false');
    expect(beeper.nodes.phase.textContent).toBe('Hunting');

    const gps = setup({ tier: 3 });
    deal(gps);
    gps.dog.state = 'pointing'; gps.dog.pos.x = 5;
    gps.hud.update(gps.ctx, .2);
    expect(gps.nodes.panel.dataset.delivered).toBe('false');
    expect(gps.nodes.phase.textContent).toBe('Watch the cover');

    const bell = setup({ tier: 0 });
    deal(bell);
    bell.dog.state = 'pointing'; bell.dog.pos.x = 5;
    bell.hud.update(bell.ctx, .2);
    expect(bell.nodes.panel.dataset.delivered).toBe('true');
    expect(bell.nodes.phase.textContent).toBe('Bird brought to hand');
    expect(bell.nodes.locator.hidden).toBe(true);
  });

  it('ends GPS delivery quiet time on Quail when tracking work starts, regardless of guidance copy', () => {
    const s = setup({ areaId: 'quail-fields', tier: 2 });
    s.gun.shells = 3;
    s.dog.state = 'quartering';
    s.state.birds = [{ id: 1, state: 'retrieved' } as never, { id: 2, state: 'hidden' } as never];
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.delivered).toBe('true');
    expect(s.nodes.phase.textContent).toBe('Bird brought to hand');
    // Quail has no authored trackingApproachGuidance; state alone must still win.
    s.dog.state = 'tracking'; s.dog.scentStage = 'stalking'; s.dog.pos.x = 40;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.delivered).toBe('false');
    expect(s.nodes.phase.textContent).toBe('');
    expect(s.nodes.guidance.textContent).toBeTruthy();
    s.dog.state = 'quartering';
    s.hud.update(s.ctx, .2);
    expect(s.nodes.panel.dataset.delivered).toBe('false');
    expect(s.nodes.phase.textContent).toBe('');

    // Release itself still gets its delivery beat even if scent work has begun,
    // then the next GPS tracking update ends it for good.
    const release = setup({ areaId: 'quail-fields', tier: 2 });
    release.gun.shells = 3;
    release.dog.state = 'tracking'; release.dog.scentStage = 'stalking'; release.dog.pos.x = 40;
    release.state.birds = [{ id: 1, state: 'retrieved' } as never, { id: 2, state: 'hidden' } as never];
    release.hud.update(release.ctx, .2);
    expect(release.nodes.panel.dataset.delivered).toBe('true');
    expect(release.nodes.phase.textContent).toBe('Bird brought to hand');
    release.hud.update(release.ctx, .2);
    expect(release.nodes.panel.dataset.delivered).toBe('false');
    expect(release.nodes.phase.textContent).toBe('');
  });

  it('gates live callouts with structured metadata and clears stale gear callouts', () => {
    setHuntAssists({ ...huntAssists(), hints: false });
    const opts = { tier: 0 };
    const s = setup(opts);
    const events = new EventTarget();
    (s.hud as unknown as { bindCalloutEvents(events: EventTarget, options?: AddEventListenerOptions): void })
      .bindCalloutEvents(events);
    const emit = (type: string, detail: string, meta?: DogFeedbackMeta) => {
      const event = new CustomEvent<string>(type, { detail }) as DogFeedbackEvent;
      if (meta) event.dogFeedback = meta;
      events.dispatchEvent(event);
    };
    // Bell with hints off: first point and spontaneous notes never time-leak.
    emit('hunt-milestone', "Millie's first point", { kind: 'milestone', milestone: 'first-point' });
    expect(s.nodes.dogCallout.hidden).toBe(true);
    emit('dog-feedback', 'Millie relocated · on point again', { kind: 'note', note: 'relocated' });
    expect(s.nodes.dogCallout.hidden).toBe(true);
    emit('dog-feedback', 'Millie is creeping in · whoa to steady', { kind: 'note', note: 'creep' });
    expect(s.nodes.dogCallout.hidden).toBe(true);
    // Explicit Bell command gets neutral acknowledgement with no state.
    emit('dog-feedback', 'Hunt on · Millie is on point',
      { kind: 'command', command: 'release', responses: ['busy'], states: ['pointing'] });
    expect(s.nodes.dogCallout.hidden).toBe(false);
    expect(s.nodes.dogCallout.textContent).toBe('Hunt on');

    // Beeper shows point-only outcomes and first point; other work stays hidden.
    const b = setup({ tier: 1 });
    const bEvents = new EventTarget();
    (b.hud as unknown as { bindCalloutEvents(events: EventTarget): void }).bindCalloutEvents(bEvents);
    const emitB = (type: string, detail: string, meta?: DogFeedbackMeta) => {
      const event = new CustomEvent<string>(type, { detail }) as DogFeedbackEvent;
      if (meta) event.dogFeedback = meta;
      bEvents.dispatchEvent(event);
    };
    emitB('hunt-milestone', "Millie's first point", { kind: 'milestone', milestone: 'first-point' });
    expect(b.nodes.dogCallout.textContent).toBe("Millie's first point");
    expect(b.nodes.dogCallout.hidden).toBe(false);
    const b2 = setup({ tier: 1 });
    const b2Events = new EventTarget();
    (b2.hud as unknown as { bindCalloutEvents(events: EventTarget): void }).bindCalloutEvents(b2Events);
    const emitB2 = (type: string, detail: string, meta?: DogFeedbackMeta) => {
      const event = new CustomEvent<string>(type, { detail }) as DogFeedbackEvent;
      if (meta) event.dogFeedback = meta;
      b2Events.dispatchEvent(event);
    };
    emitB2('dog-feedback', 'Whoa · Millie steady on point',
      { kind: 'command', command: 'whoa', responses: ['steadied'], states: ['pointing'] });
    expect(b2.nodes.dogCallout.textContent).toBe('Whoa · Millie steady on point');
    emitB2('dog-feedback', 'Whoa · Millie is backing',
      { kind: 'command', command: 'whoa', responses: ['busy'], states: ['honoring'] });
    expect(b2.nodes.dogCallout.textContent).toBe('Whoa');
    expect(b2.nodes.dogCallout.textContent).not.toContain('backing');
    b2.nodes.dogCallout.hidden = true;
    emitB2('dog-feedback', 'Millie is creeping in · whoa to steady', { kind: 'note', note: 'creep' });
    expect(b2.nodes.dogCallout.hidden).toBe(true);

    // GPS gets full notes; changing gear clears the gear-derived callout.
    const gpsOpts = { tier: 3 };
    const g = setup(gpsOpts);
    const gEvents = new EventTarget();
    (g.hud as unknown as { bindCalloutEvents(events: EventTarget): void }).bindCalloutEvents(gEvents);
    gEvents.dispatchEvent(Object.assign(new CustomEvent<string>('dog-feedback',
      { detail: 'Millie is creeping in · whoa to steady' }), { dogFeedback: { kind: 'note', note: 'creep' } }));
    expect(g.nodes.dogCallout.textContent).toBe('Millie is creeping in · whoa to steady');
    gpsOpts.tier = 0;
    g.hud.update(g.ctx, .2);
    expect(g.nodes.dogCallout.hidden).toBe(true);
    expect(g.nodes.dogCallout.textContent).toBe('');
    // Undecorated safety cues stay visible across gear changes.
    gEvents.dispatchEvent(new CustomEvent('dog-feedback', { detail: 'Dog in the line of fire · never swing through your dog' }));
    expect(g.nodes.dogCallout.hidden).toBe(false);
    gpsOpts.tier = 1;
    g.hud.update(g.ctx, .2);
    expect(g.nodes.dogCallout.hidden).toBe(false);
    expect(g.nodes.dogCallout.textContent).toBe('Dog in the line of fire · never swing through your dog');
  });

  it('gives Bell no point leak, Beeper only invariant point copy, and GPS the range/heading detail', () => {
    const read = (o: { areaId: string; tier: number; hints: boolean; state: string; rangeM: number; heading: number }) => {
      setHuntAssists({ ...huntAssists(), hints: o.hints });
      const s = setup({ areaId: o.areaId, tier: o.tier });
      s.gun.shells = 3;
      s.dog.state = o.state as Dog['state'];
      s.dog.pos.x = o.rangeM; s.dog.pos.y = 0; s.dog.heading = o.heading;
      s.hud.update(s.ctx, .2);
      return { cue: s.nodes.guidance.textContent, phase: s.nodes.phase.textContent,
        locatorHidden: s.nodes.locator.hidden, encounter: s.nodes.panel.dataset.encounter };
    };
    const areas = ['pheasant-coverts', 'quail-fields'];
    const ranges = [3, 5, 10, 19, 20, 24, 30, 42, 60];
    const headings = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
    for (const areaId of areas) {
      const searching = read({ areaId, tier: 0, hints: true, state: 'quartering', rangeM: 12, heading: 0 }).cue;
      expect(searching).toBeTruthy();
      // Bell + hints with First Hunt tips off: all three states read identically.
      const tracking = read({ areaId, tier: 0, hints: true, state: 'tracking', rangeM: 30, heading: Math.PI }).cue;
      expect(tracking).toBe(searching);
      for (const rangeM of ranges) for (const heading of headings) {
        expect(read({ areaId, tier: 0, hints: true, state: 'pointing', rangeM, heading }).cue).toBe(searching);
        expect(read({ areaId, tier: 0, hints: true, state: 'tracking', rangeM, heading }).cue).toBe(searching);
      }
      expect(read({ areaId, tier: 0, hints: false, state: 'quartering', rangeM: 12, heading: 0 }).cue).toBe('');
      expect(read({ areaId, tier: 0, hints: false, state: 'pointing', rangeM: 5, heading: 1 }).cue).toBe('');
      expect(read({ areaId, tier: 0, hints: false, state: 'tracking', rangeM: 30, heading: 1 }).cue).toBe('');
    }
    const beeper = new Set<string>();
    for (const areaId of areas) for (const rangeM of ranges) for (const heading of headings) {
      const { cue } = read({ areaId, tier: 1, hints: true, state: 'pointing', rangeM, heading });
      expect(cue).toBeTruthy();
      expect(cue).not.toMatch(/\d|°|\b(?:N|NE|E|SE|S|SW|W|NW)\b|rooster|grass edge|downhill|early rise|Dog facing/i);
      beeper.add(cue);
    }
    expect(beeper.size).toBe(1);
    expect(read({ areaId: 'pheasant-coverts', tier: 1, hints: false, state: 'pointing', rangeM: 5, heading: 1 }).cue).toBe('');
    expect(read({ areaId: 'quail-fields', tier: 1, hints: false, state: 'quartering', rangeM: 12, heading: 0 }).cue).toBe('');
    // Only GPS (tier 2+) gets point copy that varies with heading/range.
    const near = read({ areaId: 'pheasant-coverts', tier: 2, hints: true, state: 'pointing', rangeM: 5, heading: Math.PI / 2 }).cue;
    const far = read({ areaId: 'pheasant-coverts', tier: 2, hints: true, state: 'pointing', rangeM: 30, heading: Math.PI / 2 }).cue;
    expect(near).toContain('Dog facing');
    expect(near).not.toBe(far);
    const bellPoint = read({ areaId: 'pheasant-coverts', tier: 0, hints: true, state: 'pointing', rangeM: 5, heading: 0 });
    expect(bellPoint.phase).toBe('Hunting');
    expect(bellPoint.locatorHidden).toBe(true);
    expect(bellPoint.encounter).toBe('search');
    expect(read({ areaId: 'pheasant-coverts', tier: 1, hints: true, state: 'pointing', rangeM: 5, heading: 0 }).encounter).toBe('point');
    expect(read({ areaId: 'pheasant-coverts', tier: 0, hints: true, state: 'retrieving', rangeM: 5, heading: 0 }).encounter).toBe('search');
    expect(read({ areaId: 'pheasant-coverts', tier: 2, hints: true, state: 'retrieving', rangeM: 5, heading: 0 }).encounter).toBe('retrieve');
  });

  it('drops a coaching hint the frame its state ends, without breaking Bell state neutrality', () => {
    const s = setup({ tier: 3 });
    s.dog.state = 'tracking'; s.dog.scentStage = 'none'; s.dog.pos.x = 20;
    s.hud.update(s.ctx, .2);
    s.nodes.guideLine.hidden = false;
    s.nodes.guideLine.textContent = 'Your dog is working scent. Follow the search and give room.';
    s.hud.update(s.ctx, .2);
    // The dog goes on point. The old scent line is gone on this same frame.
    s.dog.state = 'pointing'; s.dog.pos.x = 20;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.guideLine.hidden).toBe(true);
    expect(s.nodes.guideLine.textContent).toBe('');
    expect(s.nodes.phase.textContent).toBe('Walk in quietly');
    expect(s.nodes.guidance.textContent).not.toContain('working scent');
    // A point hint cannot outlive the rise either.
    s.nodes.guideLine.hidden = false;
    s.nodes.guideLine.textContent = 'Hold G to look closer at your dog.';
    s.hud.update(s.ctx, .2);
    s.birds.riseActive = true;
    s.hud.update(s.ctx, .2);
    expect(s.nodes.guideLine.hidden).toBe(true);
    expect(s.nodes.guideLine.textContent).toBe('');

    // Bell hides point and tracking, so a hidden point never drops its line.
    const bell = setup({ tier: 0 });
    bell.dog.state = 'quartering'; bell.dog.pos.x = 12;
    bell.hud.update(bell.ctx, .2);
    bell.nodes.guideLine.hidden = false;
    bell.nodes.guideLine.textContent = 'Hold G to study your dog. If the dog freezes on point, walk in slowly.';
    bell.hud.update(bell.ctx, .2);
    bell.dog.state = 'pointing'; bell.dog.pos.x = 12;
    bell.hud.update(bell.ctx, .2);
    expect(bell.nodes.guideLine.hidden).toBe(false);
    expect(bell.nodes.guideLine.textContent).toContain('If the dog freezes on point');
  });
  it('shows unmarked-fall cues for Bell and distinguishes a rejected Dead bird there', () => {
    const s = setup({ tier: 0 });
    const events = new EventTarget();
    (s.hud as unknown as { bindCalloutEvents(events: EventTarget): void }).bindCalloutEvents(events);
    const emit = (detail: string, meta: DogFeedbackMeta) => {
      const event = new CustomEvent<string>('dog-feedback', { detail }) as DogFeedbackEvent;
      event.dogFeedback = meta;
      events.dispatchEvent(event);
    };
    emit(UNMARKED_FALL_NOTICE, { kind: 'unmarked-fall', stage: 'notice' });
    expect(s.nodes.dogCallout.hidden).toBe(false);
    expect(s.nodes.dogCallout.textContent).toBe(UNMARKED_FALL_NOTICE);
    emit(UNMARKED_FALL_PROMPT, { kind: 'unmarked-fall', stage: 'ready' });
    expect(s.nodes.dogCallout.textContent).toBe(UNMARKED_FALL_PROMPT);
    emit('Dead bird · GSP is on point', { kind: 'command', command: 'dead', responses: ['busy'], states: ['pointing'] });
    expect(s.nodes.dogCallout.textContent).toBe('Dead bird · not sent');
    emit('Dead bird · GSP hunting the fall', { kind: 'command', command: 'dead', responses: ['hunting-dead'], states: ['quartering'] });
    expect(s.nodes.dogCallout.textContent).toBe('Dead bird');
  });
});

