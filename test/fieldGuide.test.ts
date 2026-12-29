import { describe, expect, it } from 'vitest';
import { FIELD_GUIDE_KEY, FieldGuide, guideContextKey, readFieldGuide, type FieldGuideSnapshot, type GuideInput } from '../src/three/fieldGuide';

const snapshot = (change: Partial<FieldGuideSnapshot> = {}): FieldGuideSnapshot => ({
  active: true, input: 'touch', areaId: 'quail-fields', x: 0, z: 0, yaw: 0, pitch: 0,
  rise: false, mounted: false, gunId: 'remington-870', shells: 3, reloading: false, retrieved: 0,
  dog: { state: 'quartering', scentStage: 'none', rangeM: 15, heading: 0, carrying: false,
    allAtHeel: false, searchAreaChecked: false, waitingForHandler: false }, ...change,
});
const dog = (changes: Partial<FieldGuideSnapshot['dog']>) => ({ ...snapshot().dog, ...changes });

describe('first-hunt guide', () => {
  it('survives absent, blocked and malformed optional storage without touching career', () => {
    expect(readFieldGuide(null)).toEqual({ disabled: false, learned: [], shown: [] });
    expect(readFieldGuide({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('must not write'); } })).toEqual(readFieldGuide(null));
    const keys: string[] = [];
    const stored = readFieldGuide({ getItem(key) { keys.push(key); return JSON.stringify({ disabled: true, learned: ['move/touch', 'move/touch', false, '<script>'], shown: {} }); }, setItem() { throw new Error('read only'); } });
    expect(keys).toEqual([FIELD_GUIDE_KEY]); expect(stored).toEqual({ disabled: true, learned: ['move/touch'], shown: [] });
  });

  it('asks for Look Closer first at a distant point, uses the real dog name, and learns from the actual hold', () => {
    const pointLearned = () => new FieldGuide({ disabled: false, learned: ['point/quail-fields'], shown: [] });
    const far = snapshot({ input: 'desktop', dogName: 'Mabel', dog: dog({ state: 'pointing', rangeM: 30 }) });
    const guide = pointLearned();
    expect(guide.update(far, .2)).toBe('Hold G to look closer at Mabel.');
    expect(pointLearned().update({ ...far, input: 'touch' }, .2)).toBe('Hold Look to study Mabel.');
    expect(pointLearned().update({ ...far, dogName: undefined }, .2)).toBe('Hold G to look closer at your dog.');
    // A dog already close needs no closer look.
    expect(pointLearned().update({ ...far, dog: dog({ state: 'pointing', rangeM: 12 }) }, .2)).not.toContain('look closer');
    guide.update({ ...far, looking: true }, .2);
    expect(guide.snapshot().learned).toContain('look/desktop');
    expect(guide.update(far, .2) ?? '').not.toContain('look closer');
    expect(readFieldGuide({ getItem: () => JSON.stringify({ learned: ['look/touch'] }), setItem() {} }).learned).toEqual(['look/touch']);
  });

  it('teaches generic Look Closer after movement is learned and retires it on Look', () => {
    const guide = new FieldGuide({ disabled: false, learned: ['cast/desktop', 'trail/quail-fields'], shown: [] });
    const quiet = snapshot({ input: 'desktop', dogName: 'Juniper' });
    const lesson = 'Hold G to study Juniper. If the dog freezes on point, walk in slowly.';
    expect(guide.update(quiet, .2)).toContain('WASD walks');
    expect(guide.update(quiet, .2)).not.toContain('study Juniper');
    // Movement must be demonstrated by walking plus looking before Look is taught.
    guide.update(snapshot({ input: 'desktop', dogName: 'Juniper', x: 1, yaw: .07 }), .2);
    guide.update(snapshot({ input: 'desktop', dogName: 'Juniper', x: 2, yaw: .14 }), .2);
    expect(guide.snapshot().learned).toContain('move/desktop');
    expect(guide.update(quiet, .2)).toBe(lesson);
    expect(guide.update(quiet, .2)).toBe(lesson);
    // The real Look hold retires it and returns the contextual search line.
    guide.update({ ...quiet, looking: true }, .2);
    expect(guide.snapshot().learned).toContain('look/desktop');
    expect(guide.update(quiet, .2)).toContain('plum');
    expect(guide.update(quiet, .2)).not.toContain('study Juniper');
    // No real name falls back to plain words, never a breed shorthand.
    expect(new FieldGuide({ disabled: false, learned: ['cast/touch', 'move/touch', 'trail/quail-fields'], shown: [] })
      .update(snapshot({ input: 'touch' }), .2))
      .toBe('Hold Look to study your dog. If the dog freezes on point, walk in slowly.');
  });

  it('retires the Look lesson independently for keyboard and touch', () => {
    const guide = new FieldGuide({ disabled: false, learned: ['cast/desktop', 'move/desktop', 'cast/touch', 'move/touch'], shown: [] });
    const keyboard = snapshot({ input: 'desktop', dogName: 'Juniper' });
    const touch = snapshot({ input: 'touch', dogName: 'Juniper' });
    expect(guide.update(keyboard, .2)).toBe('Hold G to study Juniper. If the dog freezes on point, walk in slowly.');
    guide.update({ ...keyboard, looking: true }, .2);
    expect(guide.snapshot().learned).toContain('look/desktop');
    expect(guide.snapshot().learned).not.toContain('look/touch');
    expect(guide.update(touch, .2)).toBe('Hold Look to study Juniper. If the dog freezes on point, walk in slowly.');
    guide.update({ ...touch, looking: true }, .2);
    expect(guide.snapshot().learned).toContain('look/touch');
    expect(guide.update(keyboard, .2) ?? '').not.toContain('study Juniper');
    expect(guide.update(touch, .2) ?? '').not.toContain('study Juniper');
  });

  it('gives Bell the identical generic Look lesson while quartering, tracking and pointing', () => {
    const expected = 'Hold Look to study Juniper. If the dog freezes on point, walk in slowly.';
    for (const areaId of ['pheasant-coverts', 'quail-fields']) {
      for (const state of ['quartering', 'tracking', 'pointing'] as const)
        for (const rangeM of [4, 12, 30, 60]) for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
          const guide = new FieldGuide({ disabled: false, learned: ['cast/touch', 'move/touch', `trail/${areaId}`], shown: [] });
          const text = guide.update(snapshot({ areaId, trackingTier: 0, input: 'touch', dogName: 'Juniper',
            dog: dog({ state, rangeM, heading }) }), .2);
          expect(text).toBe(expected);
          expect(text).toMatch(/If the dog freezes on point, walk in slowly\.$/);
          expect(text).not.toMatch(/\d|°|\b(?:N|NE|E|SE|S|SW|W|NW)\b|rooster|plum|yard|metre|heading|Juniper (?:is|has|holds|stands|froze)/i);
          expect(guide.snapshot().learned).not.toContain('look/touch');
        }
    }
  });

  it('keeps movement and trail teaching ahead of the Look lesson', () => {
    const guide = new FieldGuide({ disabled: false, learned: ['cast/desktop'], shown: [] });
    const quiet = snapshot({ input: 'desktop', dogName: 'Juniper', trailM: 8 });
    expect(guide.update(quiet, .2)).toContain('WASD walks');
    guide.update(snapshot({ input: 'desktop', dogName: 'Juniper', x: 1, yaw: .07, trailM: 8 }), .2);
    guide.update(snapshot({ input: 'desktop', dogName: 'Juniper', x: 2, yaw: .14, trailM: 8 }), .2);
    expect(guide.snapshot().learned).toContain('move/desktop');
    let sawLook = false, trail = '';
    for (let i = 0; i < 12; i++) {
      const text = guide.update(snapshot({ input: 'desktop', dogName: 'Juniper', trailM: 8 }), .2) ?? '';
      if (text.includes('study Juniper')) sawLook = true;
      if (text.includes('public trail')) { trail = text; break; }
    }
    expect(sawLook).toBe(true);
    expect(trail).toBe('On quiet spells, follow the public trail and let Juniper work the cover.');
  });

  it('guides the first cast, keeps it up without a time cutoff, and retires it only when the dog is actually cast', () => {
    const guide = new FieldGuide();
    const heel = snapshot({ input: 'desktop', dogName: 'Mabel', dog: dog({ state: 'heel', allAtHeel: true }) });
    expect(guide.update(heel, .2)).toBe('Walk on, or press Q, to cast Mabel.');
    for (let i = 0; i < 240; i++) expect(guide.update(heel, .25)).toBe('Walk on, or press Q, to cast Mabel.');
    expect(guide.snapshot().learned).not.toContain('cast/desktop');
    expect(guide.snapshot().shown).not.toContain('cast/desktop');
    // The dog leaving heel is the demonstration, whether by walking or Q.
    guide.update(snapshot({ input: 'desktop', dogName: 'Mabel' }), .2);
    expect(guide.snapshot().learned).toContain('cast/desktop');
    expect(new FieldGuide(guide.snapshot()).update(heel, .2) ?? '').not.toContain('to cast Mabel');
    expect(new FieldGuide().update({ ...heel, input: 'touch' }, .2)).toBe('Drag left to walk on and cast Mabel.');
  });

  it('drops the scent coaching line as soon as the dog points', () => {
    const guide = new FieldGuide();
    const tracking = snapshot({ input: 'desktop', dog: dog({ state: 'tracking', scentStage: 'none', rangeM: 28 }) });
    expect(guide.update(tracking, .2)).toContain('working scent');
    const pointing = snapshot({ input: 'desktop', dogName: 'Mabel', dog: dog({ state: 'pointing', rangeM: 26 }) });
    const line = guide.update(pointing, .2);
    expect(line).toContain('look closer');
    expect(line).not.toContain('working scent');
    const context = (s: FieldGuideSnapshot, tier: number) => guideContextKey({
      areaId: s.areaId, rise: s.rise, mounted: s.mounted, reloading: s.reloading, shells: s.shells,
      marked: !!s.marked, retrieved: s.retrieved, tier, touch: s.input === 'touch',
      dog: { state: s.dog.state, carrying: s.dog.carrying, scentStage: s.dog.scentStage,
        waitingForHandler: s.dog.waitingForHandler, searchAreaChecked: s.dog.searchAreaChecked, allAtHeel: s.dog.allAtHeel },
    });
    expect(context(pointing, 3)).not.toBe(context(tracking, 3));
    // Bell hides tracking and pointing, so its displayed line keeps one context.
    expect(context(snapshot({ dog: dog({ state: 'pointing' }) }), 0))
      .toBe(context(snapshot({ dog: dog({ state: 'tracking' }) }), 0));
  });

  it('keeps an ignored hint up with no time cutoff, and yields a contextual tip without claiming mastery', () => {
    const control = new FieldGuide();
    const heel = snapshot({ input: 'desktop', dog: dog({ state: 'heel', allAtHeel: true }) });
    for (let i = 0; i < 240; i++) expect(control.update(heel, .25)).toContain('cast');
    expect(control.snapshot().learned).not.toContain('cast/desktop');
    expect(control.snapshot().shown).not.toContain('cast/desktop');

    const context = new FieldGuide({ disabled: false, learned: ['cast/touch', 'trail/quail-fields', 'move/touch', 'look/touch'], shown: [] });
    const quiet = snapshot();
    expect(context.update(quiet, .2)).toContain('plum');
    for (let i = 0; i < 240; i++) expect(context.update(quiet, .25)).toContain('plum');
    expect(context.update(snapshot({ dog: dog({ state: 'pointing', rangeM: 12 }) }), .2)).not.toContain('plum');
    expect(context.snapshot().learned).not.toContain('search/quail-fields');
    expect(context.snapshot().shown).toEqual([]);
    // The search line is contextual: it may speak again on the next quiet spell.
    expect(context.update({ ...quiet, x: 3 }, .2)).toContain('plum');
  });

  it('teaches the public trail during a quiet spell and retires it after walking the trail with a searching dog', () => {
    const guide = new FieldGuide({ disabled: false, learned: ['cast/desktop', 'move/desktop'], shown: [] });
    let state = snapshot({ input: 'desktop', dogName: 'Mabel', trailM: 8 });
    for (let i = 0; i < 9; i++) expect(guide.update(state, .2) ?? '').not.toContain('public trail');
    expect(guide.update(state, .2)).toBe('On quiet spells, follow the public trail and let Mabel work the cover.');
    expect(guide.snapshot().learned).not.toContain('trail/quail-fields');
    for (let step = 1; step <= 10; step++) {
      state = { ...state, x: step * .5, trailM: 1 };
      guide.update(state, .25);
    }
    expect(guide.snapshot().learned).toContain('trail/quail-fields');
    expect(guide.snapshot().shown).not.toContain('trail/quail-fields');
    expect(guide.update({ ...state, x: 5.5 }, .2) ?? '').not.toContain('public trail');
  });

  it('offers the public trail once per quiet spell without nagging again in the same hunt', () => {
    const guide = new FieldGuide({ disabled: false, learned: ['cast/touch', 'move/touch'], shown: [] });
    const quiet = snapshot({ trailM: 8 });
    let first = '';
    for (let i = 0; i < 10; i++) first = guide.update(quiet, .2) ?? '';
    expect(first).toContain('public trail');
    // Quiet ends (point), then another quiet spell begins: no second trail pitch.
    guide.update(snapshot({ trailM: 8, dog: dog({ state: 'pointing', rangeM: 12 }) }), .2);
    let second = '';
    for (let i = 0; i < 12; i++) second = guide.update(quiet, .2) ?? '';
    expect(second).not.toContain('public trail');
    expect(guide.snapshot().learned).not.toContain('trail/quail-fields');
    expect(guide.snapshot().shown).toEqual([]);
    // A fresh hunt (new guide) may offer it again until it has been walked.
    const nextHunt = new FieldGuide(guide.snapshot());
    let offered = '';
    for (let i = 0; i < 10; i++) offered = nextHunt.update(quiet, .2) ?? '';
    expect(offered).toContain('public trail');
  });

  it('does not show a distant-point hint, approach or recovery advice through a Bell-only collar', () => {
    const bell = { trackingTier: 0, input: 'desktop' as GuideInput, dogName: 'Mabel' };
    const farPoint = snapshot({ ...bell, dog: dog({ state: 'pointing', rangeM: 30 }) });
    expect(new FieldGuide().update(farPoint, .2) ?? '').not.toMatch(/look closer|Walk toward|on point/i);
    const beeper = snapshot({ trackingTier: 1, input: 'desktop', dogName: 'Mabel', dog: dog({ state: 'pointing', rangeM: 10 }) });
    expect(new FieldGuide({ disabled: false, learned: ['look/desktop'], shown: [] }).update(beeper, .2)).toContain('Walk toward Mabel');
  });

  it('keeps Beeper point copy identical across range and heading on Cattail and another ground', () => {
    const areas = ['pheasant-coverts', 'quail-fields'];
    const ranges = [3, 5, 10, 11.9, 12, 18, 19.9, 20, 24, 30, 42, 43, 60];
    const headings = [0, Math.PI / 2, Math.PI, -Math.PI / 2, 1.234];
    for (const learned of [[], ['look/touch'], ['look/touch', 'point/pheasant-coverts', 'point/quail-fields']]) {
      const outputs = new Set<string | null>();
      for (const areaId of areas) for (const rangeM of ranges) for (const heading of headings) {
        const guide = new FieldGuide({ disabled: false, learned: [...learned], shown: [] });
        const text = guide.update(snapshot({ areaId, trackingTier: 1, input: 'touch', dogName: 'Mabel',
          dog: dog({ state: 'pointing', rangeM, heading }) }), .2);
        outputs.add(text);
        expect(text ?? '').not.toMatch(/\d|°|\b(?:N|NE|E|SE|S|SW|W|NW)\b|rooster|grass edge|downhill|early rise/i);
        // Beeper never records a GPS range-based walk-in or shooting threshold.
        if (!learned.includes(`point/${areaId}`)) expect(guide.snapshot().learned).not.toContain(`point/${areaId}`);
        expect(guide.snapshot().learned).not.toContain('shoot/touch');
      }
      expect(outputs.size).toBe(1);
    }
  });

  it('keeps a Bell guide line unchanged when the dog points, at any range or heading', () => {
    const ranges = [4, 12, 20, 30, 60];
    const headings = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
    for (const areaId of ['pheasant-coverts', 'quail-fields', 'sharptail-prairie']) {
      const guide = new FieldGuide({ disabled: false, learned: ['cast/touch', 'move/touch', `trail/${areaId}`], shown: [] });
      const searching = snapshot({ areaId, trackingTier: 0, input: 'touch', dogName: 'Mabel',
        dog: dog({ state: 'quartering', rangeM: 12, heading: 0 }) });
      const before = guide.update(searching, .2);
      expect(before).toBeTruthy();
      for (const rangeM of ranges) for (const heading of headings) {
        const pointing = snapshot({ areaId, trackingTier: 0, input: 'touch', dogName: 'Mabel',
          dog: dog({ state: 'pointing', rangeM, heading }) });
        expect(guide.update(pointing, .2)).toBe(before);
        const tracking = snapshot({ areaId, trackingTier: 0, input: 'touch', dogName: 'Mabel',
          dog: dog({ state: 'tracking', rangeM, heading }) });
        expect(guide.update(tracking, .2)).toBe(before);
      }
    }
    // A post-flight search line also survives a hidden Bell point.
    const follow = new FieldGuide({ disabled: false, learned: ['cast/touch', 'move/touch'], shown: [] });
    const field = snapshot({ areaId: 'sharptail-prairie', trackingTier: 0, input: 'touch', dogName: 'Mabel' });
    follow.update({ ...field, rise: true }, .2);
    const cue = follow.update(field, .2);
    expect(cue).toContain('next wind lane');
    expect(follow.update({ ...field, dog: dog({ state: 'pointing', rangeM: 5, heading: 1 }) }, .2)).toBe(cue);
  });

  it('learns movement from actual walking plus looking, separately for each input', () => {
    const guide = new FieldGuide(); guide.update(snapshot(), .1);
    for (let i = 1; i < 5; i++) guide.update(snapshot({ x: i, yaw: i * .05 }), .2);
    expect(guide.snapshot().learned).toContain('move/touch');
    expect(guide.update(snapshot({ input: 'drag-look' }), .1)).toContain('Drag to look');
    expect(guide.snapshot().learned).not.toContain('move/drag-look');
  });

  it('never teaches over the shot or while paused and does not consume hidden tips', () => {
    const guide = new FieldGuide();
    for (let i = 0; i < 100; i++) expect(guide.update(snapshot({ rise: true }), .25)).toBeNull();
    expect(guide.update(snapshot({ mounted: true }), .2)).toBeNull();
    expect(guide.update(snapshot({ active: false }), .2)).toBeNull();
    expect(guide.snapshot().shown).toEqual([]);
    expect(guide.update(snapshot(), .2)).toContain('Drag left');
  });

  it('teaches look, a deliberate unhurried walk-in, then firing without repeating the status strip', () => {
    for (const areaId of ['quail-fields', 'sharptail-prairie', 'chukar-ridge']) {
      const guide = new FieldGuide();
      const far = snapshot({ areaId, dogName: 'Mabel', dog: dog({ state: 'pointing', rangeM: 20 }) });
      expect(guide.update(far, .2)).toContain('Hold Look to study Mabel');
      expect(guide.update({ ...far, looking: true }, .2)).toBe('Walk toward Mabel. Slow down and let Mabel hold the point.');
      // Sprinting closer is not a deliberate walk-in and does not teach it.
      expect(guide.update({ ...far, looking: true, running: true, dog: dog({ state: 'pointing', rangeM: 15 }) }, .2)).toContain('be walking when you reach Mabel');
      expect(guide.snapshot().learned).not.toContain(`point/${areaId}`);
      expect(guide.update({ ...far, looking: true, dog: dog({ state: 'pointing', rangeM: 16 }) }, .2)).toContain('release to fire');
      expect(guide.snapshot().learned).toContain(`point/${areaId}`);
    }
    const close = new FieldGuide({ disabled: false, learned: ['look/desktop'], shown: [] });
    expect(close.update(snapshot({ input: 'desktop', dogName: 'Mabel', dog: dog({ state: 'pointing', rangeM: 8 }) }), .2)).toBe('Walk toward Mabel. Ease in slowly.');
    // A distant point does not teach firing until the dog is close enough to read.
    const far = new FieldGuide({ disabled: false, learned: ['look/touch', 'point/quail-fields'], shown: [] });
    expect(far.update(snapshot({ dog: dog({ state: 'pointing', rangeM: 40 }) }), .2) ?? '').not.toContain('Shotgun');
    expect(far.update(snapshot({ dog: dog({ state: 'pointing', rangeM: 20 }) }), .2)).toContain('release to fire');
  });

  it('teaches the actual mouse, fallback and touch shooting paths', () => {
    for (const [input, phrase] of [['touch', 'Release over Lower'], ['desktop', 'right mouse'], ['drag-look', 'Space fires']] as [GuideInput, string][]) {
      const guide = new FieldGuide({ disabled: false, shown: [], learned: ['point/quail-fields', 'look/touch', 'look/desktop', 'look/drag-look'] });
      expect(guide.update(snapshot({ input, dog: dog({ state: 'pointing' }) }), .1)).toContain(phrase);
    }
  });

  it('learns firing only from a real shell decrease in the same gun and input', () => {
    const guide = new FieldGuide(); guide.update(snapshot({ mounted: true }), .1);
    guide.update(snapshot({ mounted: true, shells: 2 }), .1);
    expect(guide.snapshot().learned).toContain('shoot/touch');
    const changed = new FieldGuide(); changed.update(snapshot(), .1);
    changed.update(snapshot({ shells: 2, gunId: 'side-by-side' }), .1);
    expect(changed.snapshot().learned).not.toContain('shoot/touch');
  });

  it('teaches reload when empty and retires it only after shells are actually loaded', () => {
    const guide = new FieldGuide({ disabled: false, learned: ['cast/desktop'], shown: [] });
    const empty = snapshot({ input: 'desktop', shells: 0 });
    expect(guide.update(empty, .2)).toBe('Press R to reload before the next rise.');
    expect(guide.update({ ...empty, reloading: true }, .2)).toBeNull();
    expect(guide.snapshot().learned).not.toContain('reload/desktop');
    guide.update({ ...empty, reloading: false, shells: 2 }, .2);
    expect(guide.snapshot().learned).toContain('reload/desktop');
    expect(guide.update({ ...empty, shells: 3 }, .2) ?? '').not.toContain('reload');
    expect(new FieldGuide({ disabled: false, learned: ['cast/desktop'], shown: [] }).update({ ...empty, input: 'touch' }, .2)).toBe('Tap Reload before the next rise.');
    // A bird coming to hand is not interrupted by the empty-gun reminder.
    const carry = snapshot({ input: 'desktop', dogName: 'Mabel', shells: 0, dog: dog({ state: 'retrieving', carrying: true }) });
    expect(new FieldGuide({ disabled: false, learned: ['look/desktop', 'point/quail-fields', 'shoot/desktop'], shown: [] }).update(carry, .2))
      .toBe('Let Mabel bring the bird to hand. No pickup button is needed.');
  });

  it('guides mark, recovery and delivery with the dog name and retires delivery only when the bird is actually retrieved', () => {
    const guide = new FieldGuide({ disabled: false, learned: ['cast/desktop', 'trail/quail-fields', 'move/desktop', 'look/desktop', 'point/quail-fields', 'shoot/desktop'], shown: [] });
    const marked = snapshot({ input: 'desktop', dogName: 'Mabel', marked: true, dog: dog({ state: 'quartering' }) });
    expect(guide.update(marked, .2)).toBe('Face the mark, then press C to cast Mabel to it.');
    guide.update({ ...marked, dog: dog({ state: 'tracking' }) }, .2);
    expect(guide.snapshot().learned).toContain('mark/desktop');
    const fall = snapshot({ input: 'desktop', dogName: 'Mabel', dog: dog({ state: 'retrieving', carrying: false }) });
    expect(guide.update(fall, .2)).toContain('Mabel is hunting the fallen bird');
    expect(guide.snapshot().learned).not.toContain('retrieve');
    const carrying = snapshot({ input: 'desktop', dogName: 'Mabel', dog: dog({ state: 'retrieving', carrying: true }) });
    expect(guide.update(carrying, .2)).toBe('Let Mabel bring the bird to hand. No pickup button is needed.');
    expect(guide.snapshot().learned).not.toContain('retrieve');
    guide.update({ ...carrying, retrieved: 1 }, .2);
    expect(guide.snapshot().learned).toContain('retrieve');
    expect(guide.update({ ...carrying, retrieved: 1 }, .2) ?? '').not.toContain('bird');
    expect(new FieldGuide().update(snapshot({ marked: true, dog: dog({ state: 'whoa' }) }), .2)).toContain('Dog ▸ This way');
  });

  it('teaches the touch carry-back look gesture in the existing retrieve line and leaves desktop and other phases unchanged', () => {
    const touchCarry = snapshot({ input: 'touch', dogName: 'Mabel', dog: dog({ state: 'retrieving', carrying: true }) });
    const copy = 'Drag down on the right to watch the handoff. No pickup needed.';
    const guide = new FieldGuide();
    expect(guide.update(touchCarry, .2)).toBe(copy);
    // The same single contextual line stays up for the whole carry back.
    for (let i = 0; i < 240; i++) expect(guide.update(touchCarry, .25)).toBe(copy);
    expect(guide.snapshot().learned).not.toContain('retrieve');
    expect(guide.snapshot().shown).toEqual([]);
    guide.update({ ...touchCarry, retrieved: 1 }, .2);
    expect(guide.snapshot().learned).toContain('retrieve');
    // Desktop and the drag-look fallback keep the established carry copy.
    for (const input of ['desktop', 'drag-look'] as GuideInput[]) {
      expect(new FieldGuide().update({ ...touchCarry, input }, .2))
        .toBe('Let Mabel bring the bird to hand. No pickup button is needed.');
    }
    // Before the dog has the bird, and in other phases, touch gets no handoff drag cue.
    const searching = new FieldGuide();
    expect(searching.update({ ...touchCarry, dog: dog({ state: 'retrieving', carrying: false }) }, .2))
      .toBe('Mabel is hunting the fallen bird. Give Mabel time to recover it.');
    expect(searching.update({ ...touchCarry, dog: dog({ state: 'pointing' }) }, .2) ?? '').not.toContain('Drag down');
    const quietTouch = new FieldGuide({ disabled: false, learned: ['cast/touch'], shown: [] });
    expect(quietTouch.update(snapshot({ input: 'touch', dogName: 'Mabel' }), .2)).toContain('Drag left');
    expect(quietTouch.update(snapshot({ input: 'touch', dogName: 'Mabel' }), .2) ?? '').not.toContain('watch the handoff');
    // The existing card still yields to the same interruptions without learning or queueing.
    for (const blocked of [{ rise: true }, { mounted: true }, { reloading: true }, { active: false }]) {
      const blockedGuide = new FieldGuide();
      expect(blockedGuide.update({ ...touchCarry, ...blocked }, .2)).toBeNull();
      expect(blockedGuide.snapshot().learned).not.toContain('retrieve');
    }
  });

  it('preserves pheasant scent advice without claiming a bird location', () => {
    const guide = new FieldGuide();
    expect(guide.update(snapshot({ areaId: 'pheasant-coverts', dog: dog({ state: 'tracking', rangeM: 45, scentStage: 'stalking' }) }), .1)).toContain('close the gap');
    expect(guide.update(snapshot({ areaId: 'chukar-ridge', dog: dog({ state: 'tracking', waitingForHandler: true }) }), .1)).toContain('waiting on scent');
    expect(guide.update(snapshot({ areaId: 'pheasant-coverts', dog: dog({ state: 'pointing' }) }), .1)).toContain('identify the rooster');
  });

  it('does not ask for a whistle during the opening heel pose, or before the brace is home', () => {
    const guide = new FieldGuide();
    const opening = guide.update(snapshot({ dog: dog({ state: 'heel', allAtHeel: true }) }), .1) ?? '';
    expect(opening).not.toContain('Whistle'); expect(opening).toContain('cast');
    guide.update(snapshot(), .1);
    expect(guide.update(snapshot({ dog: dog({ state: 'heel', allAtHeel: false }) }), .1) ?? '').not.toContain('Whistle');
    expect(guide.update(snapshot({ dog: dog({ state: 'heel', allAtHeel: true }) }), .1)).toContain('Hunt on');
    guide.update(snapshot(), .1); expect(guide.snapshot().learned).toContain('heel');
  });

  it('distinguishes checked ground from a deliberate heel and actual delivery from pickup', () => {
    const guide = new FieldGuide(); guide.update(snapshot(), .1);
    expect(guide.update(snapshot({ dog: dog({ state: 'heel', allAtHeel: true, searchAreaChecked: true }) }), .1)).toContain('fresh cover');
    guide.update(snapshot(), .1); expect(guide.snapshot().learned).not.toContain('heel');
    expect(guide.update(snapshot({ dog: dog({ state: 'retrieving', carrying: true }) }), .1))
      .toBe('Drag down on the right to watch the handoff. No pickup needed.');
    expect(guide.snapshot().learned).not.toContain('retrieve');
    guide.update(snapshot({ retrieved: 1 }), .1); expect(guide.snapshot().learned).toContain('retrieve');
  });

  it('dismisses across visits, can repeat tips, and never mutates its input snapshot', () => {
    const guide = new FieldGuide(); guide.setEnabled(false);
    const state = snapshot(); const before = structuredClone(state);
    expect(new FieldGuide(guide.snapshot()).update(state, .2)).toBeNull(); expect(state).toEqual(before);
    guide.reset(); expect(guide.update(state, .2)).toContain('Drag left');
  });

  it('does not learn a shot from a loadout change across pause', () => {
    const guide = new FieldGuide(); guide.update(snapshot(), .1); guide.suspend();
    guide.update(snapshot({ shells: 2 }), .1); expect(guide.snapshot().learned).not.toContain('shoot/touch');
  });

  it.each(['sharptail-prairie', 'chukar-ridge'])('teaches closing a long cast and the property point advice on %s', areaId => {
    const guide = new FieldGuide();
    const near = snapshot({ areaId, input: 'desktop', dog: dog({ state: 'tracking', scentStage: 'locating', rangeM: 20 }) });
    const nearCue = guide.update(near, .2);
    expect(nearCue).toContain(areaId === 'chukar-ridge' ? 'high side' : 'grass edge');
    // The passive tracking line does not disappear on a timer.
    for (let i = 0; i < 40; i++) expect(guide.update(near, .25)).toEqual(nearCue);
    const far = snapshot({ areaId, input: 'desktop', dog: dog({ state: 'tracking', scentStage: 'stalking', rangeM: 56 }) });
    for (let i = 0; i < 80; i++) expect(guide.update({ ...far, mounted: true }, .25)).toBeNull();
    expect(guide.update(far, .2)).toContain(areaId === 'chukar-ridge' ? 'high side' : 'grass edge');
    const point = snapshot({ areaId, input: 'desktop', dogName: 'Mabel', dog: dog({ state: 'pointing', rangeM: 56 }) });
    expect(guide.update(point, .2)).toContain('Hold G to look closer at Mabel');
    expect(guide.update({ ...point, looking: true }, .2)).toContain(areaId === 'chukar-ridge' ? 'downhill break' : 'early rise');
  });

  it('offers a species-aware next search only after an actual rise ends, holds it for its window, never after init or replay', () => {
    const state = snapshot({ areaId: 'sharptail-prairie' });
    const guide = new FieldGuide();
    expect(guide.update(state, .2) ?? '').not.toContain('If you saw');
    expect(guide.update(state, .2) ?? '').not.toContain('If you saw');
    expect(guide.update({ ...state, rise: true }, .2)).toBeNull();
    const next = guide.update(state, .2)!;
    expect(next).toContain('next wind lane'); expect(next).toContain('If you saw birds land');
    for (let i = 0; i < 40; i++) expect(guide.update(state, .25)).toEqual(next);
    expect(guide.snapshot().shown).toEqual([]);
    // The short post-flight window ends, the line yields, and that flight's
    // follow-up is not replayed later; it is not called mastery.
    for (let i = 0; i < 80; i++) guide.update(state, .25);
    expect(guide.update(state, .2) ?? '').not.toContain('If you saw');
    expect(guide.snapshot().shown).toContain('followup/sharptail-prairie');
    expect(guide.snapshot().learned).not.toContain('followup/sharptail-prairie');
    const restored = new FieldGuide(guide.snapshot()); restored.update({ ...state, rise: true }, .2);
    expect(restored.update(state, .2) ?? '').not.toContain('If you saw');
    const freshReplay = new FieldGuide();
    expect(freshReplay.update(state, .2) ?? '').not.toContain('If you saw');
  });

  it.each(['pointing', 'tracking', 'retrieving'] as const)('new %s work supersedes follow-up advice without replaying it later', state => {
    const guide = new FieldGuide();
    const field = snapshot({ areaId: 'chukar-ridge' });
    guide.update({ ...field, rise: true }, .2);
    const urgent = guide.update({ ...field, dog: dog({ state }) }, .2) ?? '';
    expect(urgent).not.toContain('fresh bench');
    expect(guide.update(field, .2) ?? '').not.toContain('fresh bench');
  });

  it('does not consume suppressed follow-up advice or carry a stale prompt across pause', () => {
    const field = snapshot({ areaId: 'chukar-ridge' });
    const guide = new FieldGuide(); guide.update({ ...field, rise: true }, .2);
    for (let i = 0; i < 100; i++) expect(guide.update({ ...field, mounted: true }, .25)).toBeNull();
    expect(guide.update(field, .2) ?? '').not.toContain('fresh bench');
    guide.update({ ...field, rise: true }, .2); guide.suspend();
    expect(guide.update(field, .2) ?? '').not.toContain('fresh bench');
    guide.update({ ...field, rise: true }, .2); guide.update({ ...field, active: false }, .2);
    expect(guide.update(field, .2) ?? '').not.toContain('fresh bench');
    guide.update({ ...field, rise: true }, .2);
    expect(guide.update(field, .2)).toContain('fresh bench');
  });
});

describe('Bell first-hunt trail arbitration', () => {
  const STEP = .2;
  const TRAIL = 'On quiet spells, follow the public trail and let Mabel work the cover.';
  const lookFor = (input: GuideInput) =>
    `${input === 'touch' ? 'Hold Look' : 'Hold G'} to study Mabel. If the dog freezes on point, walk in slowly.`;

  function drive(input: GuideInput, {
    delay = 0, trailM, seconds = 8, dogState = 'quartering', guide = new FieldGuide(),
  }: {
    delay?: number; trailM?: number; seconds?: number;
    dogState?: 'quartering' | 'tracking' | 'pointing'; guide?: FieldGuide;
  } = {}) {
    const samples: { t: number; line: string | null }[] = [];
    const transitions: { t: number; line: string | null; learned: string[] }[] = [];
    let last: string | null | undefined;
    for (let i = 0; i <= Math.round(seconds / STEP); i++) {
      const t = +(i * STEP).toFixed(2);
      const startMove = delay === 0 ? STEP : delay;
      const x = t >= startMove ? .4 + 2 * (t - startMove) : 0;
      const line = guide.update(snapshot({
        input, areaId: 'quail-fields', dogName: 'Mabel', trackingTier: 0, trailM,
        x, yaw: .04 * i,
        dog: dog({ state: i === 0 ? 'heel' : dogState, allAtHeel: i === 0 }),
      }), STEP);
      samples.push({ t, line });
      if (line !== last) { transitions.push({ t, line, learned: [...guide.snapshot().learned] }); last = line; }
    }
    return {
      guide, samples, transitions,
      at: (t: number) => samples.find(s => s.t === t)?.line ?? null,
    };
  }

  it.each(['desktop', 'touch'] as const)('gives a normal off-trail Bell walk a bounded trail turn then the Look lesson (%s)', input => {
    const expected = lookFor(input);
    const r = drive(input, { trailM: 8 });
    expect(r.at(1)).toBe(expected);
    expect(r.at(2)).toBe(TRAIL);
    expect(r.at(4)).toBe(TRAIL);
    const returned = r.transitions.find(e => e.t > 2 && e.line === expected);
    expect(returned).toBeTruthy();
    expect(returned!.t).toBeGreaterThan(4);
    expect(returned!.t).toBeLessThanOrEqual(4.4);
    expect(r.samples.filter(s => s.t > returned!.t).every(s => s.line === expected)).toBe(true);
    expect(r.transitions.filter(e => e.line === TRAIL)).toHaveLength(1);
    expect(r.guide.snapshot().learned).not.toContain(`look/${input}`);
    expect(r.guide.snapshot().learned).not.toContain('trail/quail-fields');
    expect(r.guide.snapshot().shown).toEqual([]);
  });

  it.each(['desktop', 'touch'] as const)('keeps a normal on-trail Bell walk on the Look lesson without a trail cue (%s)', input => {
    const expected = lookFor(input);
    const r = drive(input, { trailM: 1, seconds: 6 });
    expect(r.at(1)).toBe(expected);
    expect(r.at(6)).toBe(expected);
    expect(r.transitions.some(e => e.line === TRAIL)).toBe(false);
    expect(r.guide.snapshot().learned).toContain('trail/quail-fields');
    expect(r.guide.snapshot().learned).not.toContain(`look/${input}`);
    expect(r.guide.snapshot().shown).toEqual([]);
  });

  it.each([
    ['desktop', 'off-trail', 8, false],
    ['touch', 'off-trail', 8, false],
    ['desktop', 'no trail distance', undefined, false],
    ['touch', 'no trail distance', undefined, false],
    ['desktop', 'on-trail', 1, true],
    ['touch', 'on-trail', 1, true],
  ] as const)('shows Look soon after a delayed walk on %s (%s)', (input, _label, trailM, learnsTrail) => {
    const expected = lookFor(input);
    const r = drive(input, { delay: 3, trailM });
    expect(r.at(2)).toBe(TRAIL);
    const returned = r.transitions.find(e => e.t > 3 && e.line === expected);
    expect(returned).toBeTruthy();
    expect(returned!.t).toBeGreaterThan(3.8);
    expect(returned!.t).toBeLessThanOrEqual(4.4);
    expect(r.samples.filter(s => s.t > returned!.t).every(s => s.line === expected)).toBe(true);
    expect(r.transitions.filter(e => e.line === TRAIL)).toHaveLength(1);
    expect(r.guide.snapshot().learned).not.toContain(`look/${input}`);
    if (learnsTrail) expect(r.guide.snapshot().learned).toContain('trail/quail-fields');
    else expect(r.guide.snapshot().learned).not.toContain('trail/quail-fields');
    expect(r.guide.snapshot().shown).toEqual([]);
  });

  it.each(['desktop', 'touch'] as const)('keeps delayed off-trail Bell guidance identical across search, tracking and point (%s)', input => {
    const results = (['quartering', 'tracking', 'pointing'] as const)
      .map(dogState => drive(input, { delay: 3, trailM: 8, dogState }));
    const sequences = results.map(r => r.transitions.map(e => [e.t, e.line]));
    expect(sequences[1]).toEqual(sequences[0]);
    expect(sequences[2]).toEqual(sequences[0]);
    const expected = lookFor(input);
    expect(results[0].at(2)).toBe(TRAIL);
    expect(results[0].transitions.filter(e => e.t > 3 && e.line === expected)).toHaveLength(1);
    for (const r of results) expect(r.at(8)).toBe(expected);
  });

  it('preserves learned Look, tips-off and higher-priority events around the trail turn', () => {
    const learned = new FieldGuide({ disabled: false, learned: ['cast/desktop', 'move/desktop', 'look/desktop'], shown: [] });
    const learnedRun = drive('desktop', { delay: 3, trailM: 8, guide: learned });
    expect(learnedRun.at(2)).toBe(TRAIL);
    expect(learnedRun.at(8)).toBe(TRAIL);
    expect(learnedRun.samples.some(s => /Hold G to study/.test(s.line ?? ''))).toBe(false);

    const off = new FieldGuide(); off.setEnabled(false);
    const offRun = drive('touch', { delay: 3, trailM: 8, guide: off });
    expect(offRun.samples.every(s => s.line === null)).toBe(true);
    expect(offRun.guide.snapshot().shown).toEqual([]);

    const guide = new FieldGuide({ disabled: false, learned: ['cast/desktop', 'move/desktop'], shown: [] });
    const quiet = snapshot({ input: 'desktop', dogName: 'Mabel', trackingTier: 0, trailM: 8 });
    for (let i = 0; i < 9; i++) guide.update(quiet, STEP);
    expect(guide.update(quiet, STEP)).toBe(TRAIL);
    expect(guide.update({ ...quiet, rise: true }, STEP)).toBeNull();
    expect(guide.update({ ...quiet, mounted: true }, STEP)).toBeNull();
    expect(guide.update(quiet, STEP)).toBe(TRAIL);
  });
});
