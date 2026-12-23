import { describe, expect, it } from 'vitest';
import { SoundCaptionTracker, soundCaptionCopy, type SoundCaptionInput } from '../src/three/fieldSoundCaptions';

const base = (over: Partial<SoundCaptionInput> = {}): SoundCaptionInput => ({
  soundOff: true, tier: 0, dogState: 'quartering', dogGait: 'trot', dogName: 'Mabel',
  rise: false, mounted: false, retrieved: 0, carryingBirdId: null, ...over,
});

describe('sound-off collar and handoff captions', () => {
  it('stays silent while sound is audible and seeds silently when mute starts mid-hunt', () => {
    const tracker = new SoundCaptionTracker();
    expect(tracker.update(base({ soundOff: false }), .15)).toBeNull();
    expect(tracker.update(base({ soundOff: false, dogState: 'pointing', dogGait: 'still', tier: 3 }), .15)).toBeNull();
    expect(tracker.update(base({ dogState: 'pointing', dogGait: 'still', tier: 3 }), .15)).toBeNull();
    expect(tracker.current()).toBeNull();
    // Turning sound back on clears a visible caption and resets the debounce.
    expect(tracker.update(base({ dogState: 'quartering', dogGait: 'trot', tier: 3 }), .15)).toBeNull();
    expect(tracker.update(base({ dogState: 'pointing', dogGait: 'still', tier: 3 }), .15)).toBe('Beeper · Mabel is on point.');
    expect(tracker.update(base({ soundOff: false, dogState: 'pointing', dogGait: 'still', tier: 3 }), .15)).toBeNull();
    expect(tracker.current()).toBeNull();
  });

  it('captions plain Bell stopping in every still state with the same generic line, never naming point', () => {
    for (const still of [
      { dogState: 'pointing' as const, dogGait: 'still' as const },
      { dogState: 'whoa' as const, dogGait: 'still' as const },
      { dogState: 'heel' as const, dogGait: 'still' as const },
      { dogState: 'honoring' as const, dogGait: 'still' as const },
      { dogState: 'marking' as const, dogGait: 'still' as const },
    ]) {
      const tracker = new SoundCaptionTracker();
      expect(tracker.update(base(), .15)).toBeNull();
      expect(tracker.update(base(still), .15)).toBeNull();
      const caption = tracker.update(base(still), .15);
      expect(caption).toBe("Mabel's bell stopped.");
      expect(caption).not.toMatch(/point|whoa|heel|honor|mark/i);
    }
    expect(soundCaptionCopy('bell', { retrieved: 0 })).toBe('Bell stopped.');
    expect(soundCaptionCopy('bell', { dogName: 'Gus', retrieved: 0 })).toBe("Gus' bell stopped.");
  });

  it('debounces a brief stop, does not repeat for the same stop, and respects the cooldown', () => {
    const tracker = new SoundCaptionTracker();
    tracker.update(base(), .15); // baseline ringing
    // A very short stop under the settle time is ignored.
    expect(tracker.update(base({ dogGait: 'still' }), .15)).toBeNull();
    expect(tracker.update(base(), .15)).toBeNull();
    // A real stop settles and shows once, then holds without re-emitting.
    expect(tracker.update(base({ dogGait: 'still' }), .15)).toBeNull();
    expect(tracker.update(base({ dogGait: 'still' }), .15)).toBe("Mabel's bell stopped.");
    for (let i = 0; i < 10; i++) expect(tracker.update(base({ dogGait: 'still' }), .15)).toBe("Mabel's bell stopped.");
    for (let i = 0; i < 10; i++) tracker.update(base({ dogGait: 'still' }), .15);
    expect(tracker.current()).toBeNull();
    // A new stop inside the cooldown does not spam the line; a later one does.
    tracker.update(base(), .15);
    expect(tracker.update(base({ dogGait: 'still' }), .15)).toBeNull();
    expect(tracker.update(base({ dogGait: 'still' }), .15)).toBeNull();
    for (let i = 0; i < 12; i++) tracker.update(base({ dogGait: 'still' }), .15);
    tracker.update(base(), .15);
    tracker.update(base(), .15);
    expect(tracker.update(base({ dogGait: 'still' }), .15)).toBeNull();
    expect(tracker.update(base({ dogGait: 'still' }), .15)).toBe("Mabel's bell stopped.");
  });

  it('gives a qualified beeper once per point only for tier 1 and above', () => {
    const bell = new SoundCaptionTracker();
    bell.update(base({ tier: 0 }), .15);
    expect(bell.update(base({ tier: 0, dogState: 'pointing', dogGait: 'still' }), .15)).toBeNull();
    expect(bell.update(base({ tier: 0, dogState: 'pointing', dogGait: 'still' }), .15)).toBe("Mabel's bell stopped.");
    expect(bell.current()).not.toContain('Beeper');

    for (const tier of [1, 2, 3]) {
      const tracker = new SoundCaptionTracker();
      tracker.update(base({ tier }), .15);
      expect(tracker.update(base({ tier, dogState: 'pointing', dogGait: 'still' }), .15)).toBe('Beeper · Mabel is on point.');
      // Repeated repeats of the tone do not re-announce.
      for (let i = 0; i < 8; i++) expect(tracker.update(base({ tier, dogState: 'pointing', dogGait: 'still' }), .15)).toBe('Beeper · Mabel is on point.');
      for (let i = 0; i < 25; i++) tracker.update(base({ tier, dogState: 'pointing', dogGait: 'still' }), .15);
      expect(tracker.current()).toBeNull();
      // Still pointing after the caption expires: no second caption until a new point.
      expect(tracker.update(base({ tier, dogState: 'pointing', dogGait: 'still' }), .15)).toBeNull();
      tracker.update(base({ tier, dogState: 'quartering', dogGait: 'trot' }), .15);
      expect(tracker.update(base({ tier, dogState: 'pointing', dogGait: 'still' }), .15)).toBe('Beeper · Mabel is on point.');
    }
    expect(soundCaptionCopy('beeper', { dogName: 'Mabel', retrieved: 0 })).toBe('Beeper · Mabel is on point.');
    expect(soundCaptionCopy('beeper', { retrieved: 0 })).toBe('Beeper · on point.');
  });

  it('suppresses new collar captions during rise, a raised gun or the handoff approach and does not replay them afterwards', () => {
    const tracker = new SoundCaptionTracker();
    tracker.update(base({ tier: 1 }), .15);
    expect(tracker.update(base({ tier: 1, dogState: 'pointing', dogGait: 'still', rise: true }), .15)).toBeNull();
    for (let i = 0; i < 6; i++) expect(tracker.update(base({ tier: 1, dogState: 'pointing', dogGait: 'still' }), .15)).toBeNull();
    expect(tracker.current()).toBeNull();

    // A returning dog stops to present: its bell stops without a competing caption before the take.
    const offer = new SoundCaptionTracker();
    offer.update(base({ carryingBirdId: 7, dogState: 'retrieving', dogGait: 'trot' }), .15);
    for (let i = 0; i < 4; i++) expect(offer.update(base({ carryingBirdId: 7, dogState: 'retrieving', dogGait: 'still', handoff: true }), .15)).toBeNull();
    // The take itself still speaks as the handoff caption.
    expect(offer.update(base({ carryingBirdId: null, retrieved: 1, dogState: 'quartering', dogGait: 'still' }), .15)).toBe('Mabel brought the bird to hand.');
  });

  it('announces delivery only for a real carrying-to-retrieved handoff, once and with priority', () => {
    const tracker = new SoundCaptionTracker();
    tracker.update(base({ carryingBirdId: 7 }), .15);
    // Carry lost without a retrieved bird, or retrieved count without a carry: no handoff line.
    expect(tracker.update(base({ carryingBirdId: null, retrieved: 0 }), .15)).toBeNull();
    const second = new SoundCaptionTracker();
    second.update(base({ carryingBirdId: null, retrieved: 0 }), .15);
    expect(second.update(base({ carryingBirdId: null, retrieved: 1 }), .15)).toBeNull();

    const take = new SoundCaptionTracker();
    take.update(base({ carryingBirdId: 7, dogState: 'retrieving' }), .15);
    expect(take.update(base({ carryingBirdId: null, retrieved: 1, dogState: 'quartering', dogGait: 'still' }), .15)).toBe('Mabel brought the bird to hand.');
    expect(take.tone()).toBe('handoff');
    // A bell stop that follows cannot replace the higher-priority delivery line.
    for (let i = 0; i < 4; i++) expect(take.update(base({ carryingBirdId: null, retrieved: 1, dogState: 'quartering', dogGait: 'still' }), .15)).toBe('Mabel brought the bird to hand.');
    // A fresh point after the take is timely and may take over the caption.
    expect(take.update(base({ carryingBirdId: null, retrieved: 1, dogState: 'pointing', dogGait: 'still', tier: 1 }), .15)).toBe('Beeper · Mabel is on point.');
    // Reaching the hunter with the bird clears that lingering collar line, then
    // the real take replaces it with the delivery caption.
    expect(take.update(base({ carryingBirdId: 7, retrieved: 1, dogState: 'retrieving', dogGait: 'still', handoff: true, tier: 1 }), .15)).toBeNull();
    expect(take.current()).toBeNull();
    expect(take.update(base({ carryingBirdId: null, retrieved: 2, dogState: 'quartering', dogGait: 'still', tier: 1 }), .15)).toBe('Mabel brought the bird to hand.');

    // Brace deliveries and unnamed dogs read accurately.
    expect(soundCaptionCopy('handoff', { dogName: 'Mabel', retrieved: 3 }, 1)).toBe('2 birds brought to hand.');
    expect(soundCaptionCopy('handoff', { retrieved: 1 }, 0)).toBe('Bird brought to hand.');
  });
});
