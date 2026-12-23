import { describe, expect, it } from 'vitest';
import {
  headingView, hudAlert, hudHandoff, hudPhase, hudPhaseCarriesShells, hudTally, locatorView, nearestPublicTrailM, nearestRotation, windArrowDeg,
  type LocatorDog, type PhaseInput,
} from '../src/three/fieldHudModel';

const pointing: LocatorDog = { state: 'pointing', scentStage: 'none', carryingBirdId: null };

const phase = (over: Partial<PhaseInput> = {}): PhaseInput => ({
  rise: false, riseLabel: null, reloading: false, shells: 3, capacity: 3,
  dog: { state: 'quartering', scentStage: 'none', carryingBirdId: null }, rangeM: 12,
  running: false, tier: 3, areaId: 'quail-fields', touch: false, trackingCue: null,
  deliveryNotice: false, doubles: 0, ...over,
});

describe('field HUD rules-to-display', () => {
  it('draws compass and wind from the real camera and wind bearing without long-way needle spins', () => {
    expect(headingView(0)).toMatchObject({ cardinal: 'N', degrees: 0, label: 'N 000°', needleDeg: 0, ariaLabel: 'Heading N 000°' });
    expect(headingView(-Math.PI / 2)).toMatchObject({ cardinal: 'E', degrees: 90, label: 'E 090°', needleDeg: 270 });
    expect(headingView(Math.PI / 2)).toMatchObject({ cardinal: 'W', degrees: 270, label: 'W 270°', needleDeg: 90 });
    expect(nearestRotation(350, 10)).toBe(370);
    expect(nearestRotation(10, 350)).toBe(-10);
    expect(nearestRotation(10, 10)).toBe(10);
    expect(nearestRotation(NaN, 42)).toBe(42);
    expect(windArrowDeg(0, 0)).toBeCloseTo(90);
    expect(windArrowDeg(Math.PI / 2, 0)).toBeCloseTo(180);
    expect(windArrowDeg(Math.PI, 0)).toBeCloseTo(270);
    expect(windArrowDeg(0, -Math.PI / 2)).toBeCloseTo(0);
  });

  it('never gives plain Bell a locator, gives beeper only the point, and GPS its work, range and bearing', () => {
    const bell = locatorView({ tier: 0, dog: pointing, areaId: 'quail-fields', rangeM: 30, bearingRad: 0 });
    expect(bell).toMatchObject({ visible: false, status: '', distance: '', angleDeg: null });

    const beeperPoint = locatorView({ tier: 1, dog: pointing, areaId: 'quail-fields', rangeM: 30, bearingRad: 1 });
    expect(beeperPoint).toEqual({ visible: true, beeperOnly: true, onPoint: true, status: 'BEEPER · ON POINT', distance: '', angleDeg: null });
    expect(locatorView({ tier: 1, dog: { state: 'quartering', scentStage: 'none', carryingBirdId: null }, areaId: 'quail-fields', rangeM: 10, bearingRad: .4 }).visible).toBe(false);

    const gps = locatorView({ tier: 2, dog: { state: 'quartering', scentStage: 'none', carryingBirdId: null }, areaId: 'quail-fields', rangeM: 10, bearingRad: Math.PI / 2 });
    expect(gps).toEqual({ visible: true, beeperOnly: false, onPoint: false, status: 'DOG CASTING PLUM EDGES', distance: '11 YD', angleDeg: 90 });
    const gpsPoint = locatorView({ tier: 3, dog: pointing, areaId: 'quail-fields', rangeM: 10, bearingRad: 0 });
    expect(gpsPoint).toMatchObject({ visible: true, onPoint: true, status: 'DOG ON POINT', distance: '11 YD' });
    expect(locatorView({ tier: 3, dog: { ...pointing, raptorDuty: 'guarding' }, areaId: 'pheasant-coverts', rangeM: 5, bearingRad: 0 }).status).toBe('DOG GUARDING HAWK');
    expect(locatorView({ tier: 3, dog: null, rangeM: 5, bearingRad: 0 }).visible).toBe(false);
  });

  it('keeps the tally strings stable for shotgun, training and falconry', () => {
    expect(hudTally({ retrieved: 1, downOnGround: 2, shells: 2, capacity: 3 })).toBe('Bag 1 · Down 2 · Shells 2/3');
    expect(hudTally({ training: { round: 2, roundCount: 4 }, retrieved: 1, downOnGround: 2, shells: 2, capacity: 3 })).toBe('TRAINING · REP 2/4');
    expect(hudTally({ falconry: { recovered: 1, flights: 3, catches: 2 }, retrieved: 0, downOnGround: 0, shells: 3, capacity: 3 })).toBe('Bag 1 · Flights 3 · Catches 2');
  });

  it('can leave the shell count to the status line without dropping the shotgun bag or down count', () => {
    expect(hudTally({ retrieved: 1, downOnGround: 0, shells: 0, capacity: 3 }, false)).toBe('Bag 1 · Down 0');
    expect(hudTally({ training: { round: 2, roundCount: 4 }, retrieved: 0, downOnGround: 0, shells: 0, capacity: 3 }, false)).toBe('TRAINING · REP 2/4');
    expect(hudTally({ falconry: { recovered: 1, flights: 3, catches: 2 }, retrieved: 0, downOnGround: 0, shells: 0, capacity: 3 }, false)).toBe('Bag 1 · Flights 3 · Catches 2');
  });

  it('orders phase by interrupt priority: training, hawk, reload, rise, dog work, delivery, empty gun, doubles, hunting', () => {
    expect(hudPhase(phase({ training: { drill: 'honoring', rise: true }, rise: true }))).toBe('MENTOR ON POINT · HOLD YOUR DOG’S BACK');
    expect(hudPhase(phase({ training: { drill: 'steady', rise: true }, rise: true }))).toBe('PRACTICE BIRD RISE · KEEP THE DOG STEADY');
    expect(hudPhase(phase({ falconry: { phase: 'fist' }, dog: pointing }))).toBe('DOG ON POINT · WALK IN FOR THE FLUSH');
    expect(hudPhase(phase({ falconry: { phase: 'on-quarry' }, rise: false }))).toBe('HAWK HAS QUARRY · WALK IN');
    expect(hudPhase(phase({ reloading: true, shells: 1, rise: true, riseLabel: 'BOBWHITE COVEY RISE' }))).toBe('Reloading · 1/3');
    expect(hudPhase(phase({ rise: true, riseLabel: 'BOBWHITE COVEY RISE', shells: 0 }))).toBe('Bobwhite covey up · 0/3 · R reload');
    expect(hudPhase(phase({ rise: true, riseLabel: 'BOBWHITE COVEY RISE', shells: 0, touch: true }))).toBe('Bobwhite covey up · 0/3 · reload');
    expect(hudPhase(phase({ rise: true, riseLabel: 'NORTHERN BOBWHITE COVEY RISE', shells: 3 }))).toBe('Northern bobwhite covey up · 3/3');
    expect(hudPhase(phase({ rise: true, riseLabel: 'HEN FLUSH · HOLD FIRE', shells: 2 }))).toBe('Hen flush · hold fire · 2/3');
    expect(hudPhase(phase({ deliveryNotice: true, shells: 0, doubles: 1 }))).toBe('Bird brought to hand');
    expect(hudPhase(phase({ deliveryNotice: true, tier: 1, dog: pointing }))).toBe('');
    expect(hudPhase(phase({ deliveryNotice: true, tier: 2, dog: { ...pointing, state: 'tracking' }, trackingCue: 'DOG CLOSING · CLOSE THE GAP' }))).toBe('Close the gap');
    expect(hudPhase(phase({ shells: 0 }))).toBe('Shells 0/3 · R reload');
    expect(hudPhase(phase({ shells: 0, touch: true }))).toBe('Shells 0/3 · reload');
    expect(hudPhase(phase({ doubles: 2 }))).toBe('2 doubles · hunting');
    expect(hudPhase(phase({ shells: 2 }))).toBe('');
    expect(hudPhase(phase({ shells: 2, tier: 0 }))).toBe('Hunting');
  });

  it('yields the empty-gun fallback to a visible guide reload cue while keeping higher-priority messages', () => {
    expect(hudPhase(phase({ shells: 0, reloadCoach: true }))).toBe('');
    expect(hudPhase(phase({ shells: 0, reloadCoach: true, doubles: 2 }))).toBe('2 doubles · hunting');
    expect(hudPhase(phase({ shells: 0, reloadCoach: true, touch: true }))).toBe('');
    expect(hudPhase(phase({ shells: 0, reloadCoach: true, deliveryNotice: true }))).toBe('Bird brought to hand');
    expect(hudPhase(phase({ shells: 0, reloadCoach: true, tier: 2, dog: pointing }))).toBe('Walk in quietly');
    expect(hudPhase(phase({ shells: 0, reloadCoach: true, rise: true, riseLabel: 'COVEY RISE' }))).toBe('Covey up · 0/3 · R reload');
    expect(hudPhase(phase({ shells: 0, reloadCoach: true, reloading: true }))).toBe('Reloading · 0/3');
  });

  it('reports when the status line carries the shell count, mirroring its display priority', () => {
    expect(hudPhaseCarriesShells(phase({ shells: 0 }))).toBe(true);
    expect(hudPhaseCarriesShells(phase({ shells: 0, reloadCoach: true }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ shells: 0, touch: true }))).toBe(true);
    expect(hudPhaseCarriesShells(phase({ reloading: true, shells: 1 }))).toBe(true);
    expect(hudPhaseCarriesShells(phase({ rise: true, shells: 0, riseLabel: 'RISE' }))).toBe(true);
    expect(hudPhaseCarriesShells(phase({ shells: 0, deliveryNotice: true }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ training: { drill: 'honoring' }, shells: 0 }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ training: { rise: true }, shells: 0 }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ falconry: { phase: 'fist' }, shells: 0 }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ shells: 0, tier: 3, dog: { ...pointing, state: 'whoa' } }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ shells: 0, tier: 3, dog: { ...pointing, state: 'seeking' } }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ shells: 0, tier: 3, dog: { ...pointing, state: 'retrieving' } }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ shells: 0, tier: 2, dog: pointing }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ shells: 0, tier: 1, dog: pointing }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ shells: 0, tier: 3, dog: { ...pointing, state: 'tracking' }, trackingCue: 'DOG CLOSING · CLOSE THE GAP' }))).toBe(false);
    expect(hudPhaseCarriesShells(phase({ shells: 2, doubles: 2 }))).toBe(false);
  });

  it('gates dog-work phase by tracking gear so Bell cannot reveal a point or recovery', () => {
    expect(hudPhase(phase({ tier: 0, dog: pointing, rangeM: 30, trackingCue: 'DOG WORKING SCENT' }))).toBe('Hunting');
    expect(hudPhase(phase({ tier: 0, dog: { state: 'retrieving', scentStage: 'none', carryingBirdId: 4 } }))).toBe('Hunting');
    expect(hudPhase(phase({ tier: 0, dog: { state: 'whoa', scentStage: 'none', carryingBirdId: null } }))).toBe('Hunting');
    expect(hudPhase(phase({ tier: 1, dog: pointing, rangeM: 30 }))).toBe('');
    expect(hudPhase(phase({ tier: 1, dog: { state: 'retrieving', scentStage: 'none', carryingBirdId: 4 } }))).toBe('Hunting');
    expect(hudPhase(phase({ tier: 2, dog: pointing, rangeM: 12 }))).toBe('Walk in quietly');
    expect(hudPhase(phase({ tier: 2, dog: { ...pointing, state: 'tracking' }, trackingCue: 'DOG CLOSING · CLOSE THE GAP' }))).toBe('Close the gap');
    expect(hudPhase(phase({ tier: 3, dog: { state: 'retrieving', scentStage: 'none', carryingBirdId: 4 } }))).toBe('');
    expect(hudPhase(phase({ tier: 3, dog: { state: 'retrieving', scentStage: 'none', carryingBirdId: 4 }, handoff: true }))).toBe('Dog returning with bird');
    expect(hudPhase(phase({ tier: 3, dog: { state: 'retrieving', scentStage: 'none', carryingBirdId: null } }))).toBe('');
    expect(hudPhase(phase({ tier: 3, dog: { state: 'heel', scentStage: 'none', carryingBirdId: null } }))).toBe('');
  });

  it('lets the locator own dog state so the status line only adds an action', () => {
    expect(hudPhase(phase({ tier: 3, dog: pointing, rangeM: 26 }))).toBe('Walk in quietly');
    expect(hudPhase(phase({ tier: 3, dog: pointing, rangeM: 26, running: true }))).toBe('Slow your approach');
    expect(hudPhase(phase({ tier: 3, dog: pointing, rangeM: 5 }))).toBe('Watch the cover');
    expect(hudPhase(phase({ tier: 2, areaId: 'chukar-ridge', dog: pointing, rangeM: 18 }))).toBe('Hold the high side');
    expect(hudPhase(phase({ tier: 2, dog: { ...pointing, state: 'whoa' } }))).toBe('X hunt on · Q whistle in');
    expect(hudPhase(phase({ tier: 2, dog: { ...pointing, state: 'whoa' }, touch: true }))).toBe('Hunt on to release');
    for (const state of ['pointing', 'tracking', 'retrieving', 'seeking', 'quartering', 'heel'] as const) {
      const line = hudPhase(phase({ tier: 3, dog: { ...pointing, state, carryingBirdId: state === 'retrieving' ? 4 : null } }));
      expect(line).not.toMatch(/\b(dog|point|scent|returning|dead|searching|casting|closing|stopped)\b/i);
    }
  });

  it('clears the kit for a rise or raised gun and the second row while carrying to hand', () => {
    expect(hudAlert(false, false)).toBe('');
    expect(hudAlert(true, true)).toBe('rise');
    expect(hudAlert(false, true)).toBe('aim');
    expect(hudHandoff({ state: 'retrieving', carryingBirdId: 3 })).toBe(true);
    expect(hudHandoff({ state: 'retrieving', carryingBirdId: null })).toBe(false);
    expect(hudHandoff({ state: 'quartering', carryingBirdId: 3 })).toBe(false);
    expect(hudHandoff(null)).toBe(false);
  });

  it('measures public-trail distance in metres from property points for the quiet-spell cue', () => {
    const trails = [{ id: 'track', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }];
    expect(nearestPublicTrailM(trails, { x: 5, y: 3 })).toBeCloseTo(3 * .9144);
    expect(nearestPublicTrailM(trails, { x: 14, y: 5 })).toBeCloseTo(4 * .9144);
    expect(nearestPublicTrailM([], { x: 0, y: 0 })).toBe(Infinity);
  });
});
