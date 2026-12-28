import { describe, expect, it } from 'vitest';
import { PAD, PadReader, parsePadPreferences, stickResponse, type PadLike } from '../src/three/gamepad';
import { nearestBox, PadRepeat } from '../src/three/padMenus';
import { resolveShotAssistance } from '../src/three/shotAssistance';
import { AIM_PAD_HINT, loweredFireHint } from '../src/three/shotFeedback';

const pad = (buttons: Record<number, number> = {}, axes = [0, 0, 0, 0]): PadLike => ({ connected: true, axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ value: buttons[i] ?? 0, pressed: (buttons[i] ?? 0) > .05 })) });

describe('controller', () => {
  it('ignores a resting stick, reaches full at the rim and keeps its direction', () => {
    expect(stickResponse(.1, -.08)).toEqual({ x: 0, y: 0 });
    const full = stickResponse(.7, -.7);
    expect(Math.hypot(full.x, full.y)).toBeCloseTo(1); expect(full.x).toBeCloseTo(-full.y);
    expect(stickResponse(.5, 0, 2).x).toBeLessThan(stickResponse(.5, 0, 1).x);
    expect(stickResponse(NaN, 0)).toEqual({ x: 0, y: 0 });
  });

  it('reports each press and release once, and never flutters on a half-pulled trigger', () => {
    const reader = new PadReader();
    reader.read([pad({ [PAD.RT]: .2 })]); expect(reader.pressed(PAD.RT)).toBe(false);
    expect(reader.read([pad({ [PAD.RT]: .6 })])).toBe(true); expect(reader.pressed(PAD.RT)).toBe(true);
    reader.read([pad({ [PAD.RT]: .32 })]); expect(reader.isHeld(PAD.RT)).toBe(true); expect(reader.pressed(PAD.RT)).toBe(false);
    reader.read([pad({ [PAD.RT]: .1 })]); expect(reader.released(PAD.RT)).toBe(true);
  });

  it('lets go of everything when the controller is unplugged, and follows the one in use', () => {
    const reader = new PadReader();
    reader.read([null, pad({ [PAD.LT]: 1 })]); expect(reader.isHeld(PAD.LT)).toBe(true);
    reader.read([null, null]);
    expect(reader.connected).toBe(false); expect(reader.isHeld(PAD.LT)).toBe(false); expect(reader.released(PAD.LT)).toBe(true);
    reader.read([pad(), pad({ [PAD.A]: 1 })]); expect(reader.pressed(PAD.A)).toBe(true);
  });

  it('keeps safe preferences whatever is stored', () => {
    expect(parsePadPreferences(null)).toEqual({ look: 1, invertY: false, rumble: true });
    expect(parsePadPreferences('{broken')).toEqual({ look: 1, invertY: false, rumble: true });
    expect(parsePadPreferences('{"look":99,"invertY":true,"rumble":false}')).toEqual({ look: 1, invertY: true, rumble: false });
  });

  it('moves focus to the nearest control in line, not merely the nearest', () => {
    const box = (left: number, top: number) => ({ left, top, right: left + 100, bottom: top + 30 });
    const from = box(200, 100), others = [box(200, 300), box(330, 160), box(360, 100), box(60, 100)];
    expect(nearestBox(from, others, 'right')).toBe(2);
    expect(nearestBox(from, others, 'left')).toBe(3);
    expect(nearestBox(from, [others[0]], 'down')).toBe(0);
    expect(nearestBox(from, others, 'up')).toBe(-1);
  });

  it('repeats a held direction after a pause', () => {
    const repeat = new PadRepeat();
    expect(repeat.step('down', .016)).toBe('down'); expect(repeat.step('down', .1)).toBeNull();
    expect(repeat.step('down', .3)).toBe('down'); expect(repeat.step(null, .016)).toBeNull(); expect(repeat.step('down', .016)).toBe('down');
  });

  it('gives a thumbstick the shot help a thumb on glass gets, and the mouse none', () => {
    for (const challenge of ['relaxed', 'balanced', 'wild'] as const) {
      expect(resolveShotAssistance(challenge, 'difficulty', 'pad')).toEqual(resolveShotAssistance(challenge, 'difficulty', 'touch'));
      expect(resolveShotAssistance(challenge, 'generous', 'mouse').level).toBe('off');
    }
    expect(loweredFireHint('pad', false)).toBe(AIM_PAD_HINT);
  });
});
