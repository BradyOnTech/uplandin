import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { FieldInterface } from '../src/three/fieldInterface';
import { FieldGuide } from '../src/three/fieldGuide';
import { setAudioMix } from '../src/audio';
import { huntAssists, setHuntAssists } from '../src/three/assistsRuntime';

afterEach(() => {
  vi.unstubAllGlobals();
  setAudioMix({ master: 1, field: 1, music: 1 });
  setHuntAssists({ ...huntAssists(), hints: true });
});

function element(text = '') {
  return { textContent: text, hidden: false, checked: true, style: {}, dataset: {} as Record<string, string>,
    classList: { toggle: vi.fn() }, setAttribute: vi.fn() };
}

interface Setup {
  dog: Record<string, unknown>;
  state: { areaId: string; gunId: string; birds: Array<{ state: string }> };
  gun: { mount: boolean; reloading: boolean; shells: number };
  birds: { rise: boolean; marked: boolean };
  events: EventTarget;
  setTier(next: number): void;
  player: { lookCloser: number; isRunning: () => boolean };
  ui: { updateGuide(dt: number): void; touch: boolean; guideElapsed: number; guideContextKey: string; guide: FieldGuide };
  nodes: Record<string, ReturnType<typeof element>>;
  camera: THREE.PerspectiveCamera;
  context: { paused: boolean };
}

/** One real updateGuide tick with a minimal DOM, camera and shared-snapshot stand-ins. */
function setup(kind: 'quick' | 'career' = 'career', tier = 3): Setup {
  const nodes: Record<string, ReturnType<typeof element>> = {
    'first-hunt-guide': element(), 'field-caption': element(), 'sound-setting': element(), 'mouse-look-fallback': element(),
  };
  nodes['mouse-look-fallback'].hidden = true;
  nodes['field-caption'].hidden = true;
  nodes['first-hunt-guide'].hidden = true;
  vi.stubGlobal('document', { getElementById: (id: string) => nodes[id] ?? null });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  const dog: Record<string, unknown> = {
    pos: { x: 12, y: 0 }, state: 'quartering', gait: 'trot', scentStage: 'none', heading: 0,
    carryingBirdId: null, searchAreaChecked: false, waitingForHandler: false,
  };
  const state = { areaId: 'quail-fields', gunId: 'remington-870', birds: [] as Array<{ state: string }> };
  const gun = { mount: false, reloading: false, shells: 3 };
  const birds = { rise: false, marked: false };
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.6, 0);
  const context = { paused: false };
  const player = { lookCloser: 0, isRunning: () => false };
  let trackingTier = tier;
  const events = new EventTarget();
  const hunt = {
    training: null, falconry: null, dogCount: () => 1, dog: () => dog, huntState: () => state,
    simToWorld: (x: number, y: number, out: { x: number; z: number }) => Object.assign(out, { x, z: y }),
    worldToSim: (x: number, z: number, out: { x: number; y: number }) => Object.assign(out, { x, y: z }),
    areaConfig: () => ({ trails: [{ id: 'south-track', points: [{ x: 0, y: 0 }, { x: 120, y: 0 }] }] }),
    trackingGearTier: () => trackingTier, dogName: () => kind === 'career' ? 'Mabel' : 'GSP',
  };
  const ctx = {
    camera, events, get paused() { return context.paused; },
    get: (id: string) => ({
      hunt3d: hunt,
      gun: { mountProgress: () => gun.mount ? .2 : 0, isReloading: () => gun.reloading, shellsRemaining: () => gun.shells },
      birds: { isRiseActive: () => birds.rise, latestMark: () => birds.marked ? { mark: { x: 1, z: 2 } } : null },
      player,
    })[id],
  };
  const ui = Object.assign(Object.create(FieldInterface.prototype), {
    engine: { ctx }, readyState: true, entered: true, complete: false, capture: false, falconry: false, touch: false,
    guideElapsed: 0, guideContextKey: '', guide: new FieldGuide(), guideSaved: '{}', launch: kind === 'career' ? { kind } : { kind },
  }) as Setup['ui'];
  return { dog, state, gun, birds, ui, nodes, camera, context, events, player, setTier: next => { trackingTier = next; } };
}

const tick = (s: Setup, seconds = .15) => { s.ui.updateGuide(seconds); };

describe('live updateGuide wiring', () => {
  it('names a career dog, uses plain words for Quick shorthand, and names the trail', () => {
    const career = setup('career');
    career.dog.state = 'heel'; career.dog.gait = 'still';
    tick(career);
    expect(career.nodes['first-hunt-guide'].hidden).toBe(false);
    expect(career.nodes['first-hunt-guide'].textContent).toContain('to cast Mabel');

    const quick = setup('quick');
    quick.dog.state = 'heel'; quick.dog.gait = 'still';
    tick(quick);
    expect(quick.nodes['first-hunt-guide'].textContent).toBe('Walk on, or press Q, to cast your dog.');
    expect(quick.nodes['first-hunt-guide'].textContent).not.toContain('GSP');
  });

  it('mirrors plain-Bell stops when silent, honors checkbox and zero field/master mix, and never captions while audible', () => {
    // Audible: no caption when the bell stops.
    const audible = setup('career', 0);
    tick(audible);
    audible.dog.state = 'pointing'; audible.dog.gait = 'still';
    tick(audible); tick(audible);
    expect(audible.nodes['field-caption'].hidden).toBe(true);

    // Ordinary mute checkbox.
    const muted = setup('career', 0);
    muted.nodes['sound-setting'].checked = false;
    tick(muted);
    muted.dog.state = 'pointing'; muted.dog.gait = 'still';
    tick(muted); tick(muted);
    expect(muted.nodes['field-caption'].hidden).toBe(false);
    expect(muted.nodes['field-caption'].textContent).toBe("Mabel's bell stopped.");
    expect(muted.nodes['field-caption'].textContent).not.toMatch(/point/i);

    // Audio mix master = 0 (menu slider/mute) behaves like sound off.
    setAudioMix({ master: 0, field: 1, music: 1 });
    const zeroMaster = setup('career', 0);
    tick(zeroMaster);
    zeroMaster.dog.state = 'pointing'; zeroMaster.dog.gait = 'still';
    tick(zeroMaster); tick(zeroMaster);
    expect(zeroMaster.nodes['field-caption'].textContent).toBe("Mabel's bell stopped.");

    // Audio mix field = 0 also counts, even with sound enabled.
    setAudioMix({ master: 1, field: 0, music: 1 });
    const zeroField = setup('career', 0);
    tick(zeroField);
    zeroField.dog.state = 'pointing'; zeroField.dog.gait = 'still';
    tick(zeroField); tick(zeroField);
    expect(zeroField.nodes['field-caption'].textContent).toBe("Mabel's bell stopped.");
  });

  it('shows a qualified beeper caption and a delivery caption with the real name when silent', () => {
    const s = setup('career');
    s.nodes['sound-setting'].checked = false;
    // Beeper: tier 1 and above, once on entering point.
    s.dog.state = 'quartering'; s.dog.gait = 'trot';
    tick(s);
    s.dog.state = 'pointing'; s.dog.gait = 'still';
    tick(s);
    expect(s.nodes['field-caption'].textContent).toBe('Beeper · Mabel is on point.');

    // Delivery: carryingBirdId 7 -> null together with an actual retrieved bird.
    const d = setup('career');
    d.nodes['sound-setting'].checked = false;
    d.dog.state = 'retrieving'; d.dog.carryingBirdId = 7;
    tick(d);
    d.dog.state = 'quartering'; d.dog.carryingBirdId = null; d.state.birds = [{ state: 'retrieved' }];
    tick(d);
    expect(d.nodes['field-caption'].textContent).toBe('Mabel brought the bird to hand.');
  });

  it('keeps sound captions through hints-off/Purist, clears coaching, and stops captions when paused or in training', () => {
    const s = setup('career', 0);
    setHuntAssists({ ...huntAssists(), hints: false });
    s.nodes['sound-setting'].checked = false;
    tick(s);
    s.dog.state = 'pointing'; s.dog.gait = 'still';
    tick(s); tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    expect(s.nodes['field-caption'].hidden).toBe(false);
    expect(s.nodes['field-caption'].textContent).toBe("Mabel's bell stopped.");

    // Pause clears the caption; the next live tick reseeds without replaying.
    s.context.paused = true; tick(s);
    expect(s.nodes['field-caption'].hidden).toBe(true);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    s.context.paused = false; tick(s);
    expect(s.nodes['field-caption'].hidden).toBe(true);
  });

  it('keeps tier-1 guide copy invariant across range and heading with hints on, and hides it with hints off', () => {
    for (const hints of [true, false]) for (const areaId of ['pheasant-coverts', 'quail-fields']) {
      setHuntAssists({ ...huntAssists(), hints });
      const outputs = new Set<string>();
      for (const rangeM of [4, 10, 20, 30, 42, 60]) for (const heading of [0, Math.PI / 2, Math.PI]) {
        const s = setup('career', 1);
        s.state.areaId = areaId;
        s.ui.guide = new FieldGuide({ disabled: false, learned: ['look/desktop'], shown: [] });
        s.dog.state = 'pointing'; s.dog.gait = 'still';
        (s.dog.pos as { x: number }).x = rangeM; s.dog.heading = heading;
        tick(s);
        if (!hints) expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
        else {
          expect(s.nodes['first-hunt-guide'].hidden).toBe(false);
          outputs.add(s.nodes['first-hunt-guide'].textContent);
        }
      }
      if (hints) expect(outputs.size).toBe(1);
    }
  });

  it('keeps a Bell guide line alive across a hidden point, invariant by range and heading, with hints on or off', () => {
    for (const hints of [true, false]) for (const areaId of ['pheasant-coverts', 'quail-fields']) {
      setHuntAssists({ ...huntAssists(), hints });
      const outputs = new Set<string>();
      for (const rangeM of [4, 12, 30, 60]) for (const heading of [0, Math.PI / 2, Math.PI]) {
        const searching = setup('career', 0);
        searching.state.areaId = areaId;
        searching.ui.guide = new FieldGuide({ disabled: false, learned: ['cast/desktop', 'move/desktop', `trail/${areaId}`], shown: [] });
        (searching.dog.pos as { x: number }).x = rangeM; searching.dog.heading = heading;
        searching.dog.state = 'quartering'; searching.dog.gait = 'trot'; tick(searching);
        const searchingHidden = searching.nodes['first-hunt-guide'].hidden;
        const searchingText = searching.nodes['first-hunt-guide'].textContent;

        const pointing = setup('career', 0);
        pointing.state.areaId = areaId;
        pointing.ui.guide = new FieldGuide({ disabled: false, learned: ['cast/desktop', 'move/desktop', `trail/${areaId}`], shown: [] });
        (pointing.dog.pos as { x: number }).x = rangeM; pointing.dog.heading = heading;
        pointing.dog.state = 'pointing'; pointing.dog.gait = 'still'; tick(pointing);
        if (!hints) {
          expect(searchingHidden).toBe(true);
          expect(pointing.nodes['first-hunt-guide'].hidden).toBe(true);
        } else {
          expect(searchingHidden).toBe(false);
          expect(pointing.nodes['first-hunt-guide'].hidden).toBe(false);
          expect(pointing.nodes['first-hunt-guide'].textContent).toBe(searchingText);
          outputs.add(pointing.nodes['first-hunt-guide'].textContent);
        }
      }
      if (hints) expect(outputs.size).toBe(1);
    }
  });

  it('shows the generic Look lesson only with hints on, never consumes it while off, and retires it on a real Look hold', () => {
    const expected = 'Hold G to study Mabel. If the dog freezes on point, walk in slowly.';
    setHuntAssists({ ...huntAssists(), hints: false });
    const s = setup('career', 0);
    s.ui.guide = new FieldGuide({ disabled: false, learned: ['cast/desktop', 'move/desktop', 'trail/quail-fields'], shown: [] });
    s.dog.state = 'pointing'; s.dog.gait = 'still';
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    expect(s.ui.guide.snapshot().learned).not.toContain('look/desktop');

    setHuntAssists({ ...huntAssists(), hints: true });
    // The change guard hides the first resumed tick, then the lesson appears.
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(false);
    expect(s.nodes['first-hunt-guide'].textContent).toBe(expected);
    // Bell state independence through the live guide: same line for all states.
    for (const state of ['tracking', 'pointing', 'quartering'] as const) {
      s.dog.state = state; s.dog.gait = state === 'pointing' ? 'still' : 'trot';
      tick(s);
      expect(s.nodes['first-hunt-guide'].textContent).toBe(expected);
      expect(s.nodes['first-hunt-guide'].textContent).not.toMatch(/\d|°|\b(?:N|NE|E|SE|S|SW|W|NW)\b|rooster|plum|yard|metre/i);
    }
    // Holding Look (the real player look value) retires the lesson.
    s.player.lookCloser = 1; tick(s);
    expect(s.ui.guide.snapshot().learned).toContain('look/desktop');
    s.player.lookCloser = 0; s.dog.state = 'quartering'; s.dog.gait = 'trot'; tick(s);
    expect(s.nodes['first-hunt-guide'].textContent).not.toContain('study Mabel');
    expect(s.nodes['first-hunt-guide'].textContent).toContain('plum');
  });

  it('treats Master or Field at zero like the Sound off checkbox, while Music zero stays audible', () => {
    const runBell = (configure: (s: Setup) => void) => {
      const s = setup('career', 0);
      configure(s);
      tick(s);
      s.dog.state = 'pointing'; s.dog.gait = 'still';
      tick(s); tick(s);
      return s.nodes['field-caption'];
    };
    const byCheckbox = runBell(s => { s.nodes['sound-setting'].checked = false; });
    setAudioMix({ master: 0, field: 1, music: 1 });
    const byMaster = runBell(() => {});
    setAudioMix({ master: 1, field: 0, music: 1 });
    const byField = runBell(() => {});
    expect(byCheckbox.hidden).toBe(false);
    expect(byMaster.hidden).toBe(false); expect(byMaster.textContent).toBe(byCheckbox.textContent);
    expect(byField.hidden).toBe(false); expect(byField.textContent).toBe(byCheckbox.textContent);

    // Music alone at zero is not a muted field: no captions while Sound is on.
    setAudioMix({ master: 1, field: 1, music: 0 });
    const musicOnly = runBell(() => {});
    expect(musicOnly.hidden).toBe(true);
    expect(musicOnly.textContent).toBe('');

    const runCues = (configure: (s: Setup) => void) => {
      const s = setup('career', 1);
      configure(s);
      s.dog.state = 'quartering'; s.dog.gait = 'trot'; tick(s);
      s.dog.state = 'pointing'; s.dog.gait = 'still'; tick(s);
      const d = setup('career', 1);
      configure(d);
      d.dog.state = 'retrieving'; d.dog.carryingBirdId = 7; tick(d);
      d.dog.state = 'quartering'; d.dog.carryingBirdId = null;
      d.state.birds = [{ state: 'retrieved' }]; tick(d);
      return { beeper: s.nodes['field-caption'].hidden ? null : s.nodes['field-caption'].textContent,
        handoff: d.nodes['field-caption'].hidden ? null : d.nodes['field-caption'].textContent };
    };
    const checkboxCues = runCues(s => { s.nodes['sound-setting'].checked = false; });
    expect(checkboxCues).toEqual({ beeper: 'Beeper · Mabel is on point.', handoff: 'Mabel brought the bird to hand.' });
    setAudioMix({ master: 0, field: 1, music: 1 });
    expect(runCues(() => {})).toEqual(checkboxCues);
    setAudioMix({ master: 1, field: 0, music: 1 });
    expect(runCues(() => {})).toEqual(checkboxCues);
    setAudioMix({ master: 1, field: 1, music: 0 });
    expect(runCues(() => {})).toEqual({ beeper: null, handoff: null });
  });

  it('clears live caption and guide on the real pause event, then starts fresh after a paused Beeper-to-Bell change', () => {
    const s = setup('career', 1);
    s.nodes['sound-setting'].checked = false;
    const abort = new AbortController();
    (s.ui as unknown as Setup['ui'] & { bindGuideLifecycle(signal: AbortSignal): void })
      .bindGuideLifecycle(abort.signal);
    s.dog.state = 'quartering'; s.dog.gait = 'trot'; tick(s);
    s.dog.state = 'pointing'; s.dog.gait = 'still'; tick(s); tick(s);
    expect(s.nodes['field-caption'].hidden).toBe(false);
    expect(s.nodes['field-caption'].textContent).toBe('Beeper · Mabel is on point.');
    expect(s.nodes['first-hunt-guide'].hidden).toBe(false);

    // The engine emits the real pause event; updateGuide is never ticked while paused.
    s.context.paused = true;
    s.events.dispatchEvent(new CustomEvent('pause', { detail: true }));
    expect(s.nodes['field-caption'].hidden).toBe(true);
    expect(s.nodes['field-caption'].textContent).toBe('');
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    expect(s.nodes['first-hunt-guide'].textContent).toBe('');
    expect(s.ui.guideElapsed).toBe(0);

    // In paused Settings, Beeper becomes Bell and input becomes touch.
    s.setTier(0);
    s.ui.touch = true;
    s.context.paused = false;
    s.events.dispatchEvent(new CustomEvent('pause', { detail: false }));

    // The change guard holds both slots hidden for the first resumed frames.
    tick(s);
    expect(s.nodes['field-caption'].hidden).toBe(true);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    tick(s);
    expect(s.nodes['field-caption'].hidden).toBe(true);
    expect(s.nodes['field-caption'].textContent).not.toContain('Beeper');
    expect(s.nodes['first-hunt-guide'].hidden).toBe(false);
    expect(s.nodes['first-hunt-guide'].textContent).toContain('Mabel');
    expect(s.nodes['first-hunt-guide'].textContent).not.toMatch(/look closer|Walk toward|on point/i);

    // Moving again proves the tracker was rebuilt for Bell, not the old Beeper.
    s.dog.state = 'quartering'; s.dog.gait = 'trot'; tick(s, .25); tick(s, .25);
    s.dog.state = 'pointing'; s.dog.gait = 'still'; tick(s, .25);
    expect(s.nodes['field-caption'].hidden).toBe(false);
    expect(s.nodes['field-caption'].textContent).toBe("Mabel's bell stopped.");
    expect(s.nodes['field-caption'].textContent).not.toMatch(/point|beeper/i);
    abort.abort();
  });

  it('holds both slots hidden when hints change across pause and when hints change live', () => {
    const s = setup('career', 0);
    const abort = new AbortController();
    (s.ui as unknown as Setup['ui'] & { bindGuideLifecycle(signal: AbortSignal): void })
      .bindGuideLifecycle(abort.signal);
    s.dog.state = 'heel'; s.dog.gait = 'still'; tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(false);
    s.context.paused = true;
    s.events.dispatchEvent(new CustomEvent('pause', { detail: true }));
    setHuntAssists({ ...huntAssists(), hints: false });
    s.context.paused = false;
    s.events.dispatchEvent(new CustomEvent('pause', { detail: false }));
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    // Turning hints back on clears old copy and waits for a clean tick.
    setHuntAssists({ ...huntAssists(), hints: true });
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(false);
    abort.abort();
  });

  it('shows the touch carry-back gesture line through updateGuide while desktop keeps the established copy', () => {
    const touch = setup('career');
    touch.ui.touch = true;
    touch.dog.state = 'retrieving'; touch.dog.carryingBirdId = 7;
    tick(touch);
    expect(touch.nodes['first-hunt-guide'].hidden).toBe(false);
    expect(touch.nodes['first-hunt-guide'].textContent)
      .toBe('Drag down on the right to watch the handoff. No pickup needed.');
    const desktop = setup('career');
    desktop.dog.state = 'retrieving'; desktop.dog.carryingBirdId = 7;
    tick(desktop);
    expect(desktop.nodes['first-hunt-guide'].hidden).toBe(false);
    expect(desktop.nodes['first-hunt-guide'].textContent)
      .toBe('Let Mabel bring the bird to hand. No pickup button is needed.');
  });

  it('keeps coaching out of the shot and clears the partner line when mounted, rising or training', () => {
    const s = setup();
    s.dog.state = 'pointing'; (s.dog.pos as { x: number }).x = 30;
    s.gun.mount = true;
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    s.gun.mount = false;
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(false);
    expect(s.nodes['first-hunt-guide'].textContent).toContain('Hold G to look closer at Mabel');
    s.birds.rise = true;
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
  });

  it('marks only the visible empty-gun reload guide lesson for the HUD and clears it on every hide path', () => {
    const s = setup('career', 3);
    s.gun.shells = 0;
    s.dog.state = 'quartering'; s.dog.gait = 'trot';
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(false);
    expect(s.nodes['first-hunt-guide'].textContent).toBe('Press R to reload before the next rise.');
    expect(s.nodes['first-hunt-guide'].dataset.cue).toBe('reload');

    // A different guide lesson never claims the reload cue.
    s.gun.shells = 3;
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(false);
    expect(s.nodes['first-hunt-guide'].dataset.cue).toBeUndefined();

    // Reloading hides the guide and clears the marker, and completing a reload
    // teaches the lesson so later empty-gun ticks leave the HUD fallback in charge.
    s.gun.shells = 0; s.gun.reloading = true;
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(true);
    expect(s.nodes['first-hunt-guide'].dataset.cue).toBeUndefined();
    s.gun.reloading = false; s.gun.shells = 3;
    tick(s);
    s.gun.shells = 0;
    tick(s);
    expect(s.nodes['first-hunt-guide'].hidden).toBe(false);
    expect(s.nodes['first-hunt-guide'].textContent).not.toContain('reload');
    expect(s.nodes['first-hunt-guide'].dataset.cue).toBeUndefined();

    // Mounted, rising and retrieving-with-bird hide or replace the lesson.
    const variants = setup('career', 3);
    variants.gun.shells = 0;
    variants.dog.state = 'quartering'; variants.dog.gait = 'trot';
    tick(variants);
    expect(variants.nodes['first-hunt-guide'].dataset.cue).toBe('reload');
    variants.gun.mount = true;
    tick(variants);
    expect(variants.nodes['first-hunt-guide'].hidden).toBe(true);
    expect(variants.nodes['first-hunt-guide'].dataset.cue).toBeUndefined();
    variants.gun.mount = false;
    tick(variants);
    expect(variants.nodes['first-hunt-guide'].dataset.cue).toBe('reload');
    variants.birds.rise = true;
    tick(variants);
    expect(variants.nodes['first-hunt-guide'].hidden).toBe(true);
    expect(variants.nodes['first-hunt-guide'].dataset.cue).toBeUndefined();
    variants.birds.rise = false;
    variants.dog.state = 'retrieving'; variants.dog.carryingBirdId = 7;
    tick(variants);
    expect(variants.nodes['first-hunt-guide'].hidden).toBe(false);
    expect(variants.nodes['first-hunt-guide'].textContent).toContain('bring the bird to hand');
    expect(variants.nodes['first-hunt-guide'].dataset.cue).toBeUndefined();

    // Disabling tips hides and clears the guide; enabling again restores it.
    const disabled = setup('career', 3);
    disabled.gun.shells = 0;
    disabled.dog.state = 'quartering'; disabled.dog.gait = 'trot';
    disabled.ui.guide.setEnabled(false);
    tick(disabled);
    expect(disabled.nodes['first-hunt-guide'].hidden).toBe(true);
    expect(disabled.nodes['first-hunt-guide'].dataset.cue).toBeUndefined();
    disabled.ui.guide.setEnabled(true);
    tick(disabled);
    expect(disabled.nodes['first-hunt-guide'].dataset.cue).toBe('reload');

    // Hints-off and pause-event suspension clear the line and marker.
    setHuntAssists({ ...huntAssists(), hints: false });
    tick(disabled);
    expect(disabled.nodes['first-hunt-guide'].hidden).toBe(true);
    expect(disabled.nodes['first-hunt-guide'].dataset.cue).toBeUndefined();
    setHuntAssists({ ...huntAssists(), hints: true });
    tick(disabled); tick(disabled);
    expect(disabled.nodes['first-hunt-guide'].dataset.cue).toBe('reload');
    const abort = new AbortController();
    (disabled.ui as unknown as Setup['ui'] & { bindGuideLifecycle(signal: AbortSignal): void })
      .bindGuideLifecycle(abort.signal);
    disabled.context.paused = true;
    disabled.events.dispatchEvent(new CustomEvent('pause', { detail: true }));
    expect(disabled.nodes['first-hunt-guide'].hidden).toBe(true);
    expect(disabled.nodes['first-hunt-guide'].dataset.cue).toBeUndefined();
    abort.abort();
  });
});
