import { describe, it, expect } from 'vitest';
import { buildPheasantLegs, pheasantLegTuck, pheasantTailFan, pheasantWingbeat } from '../src/three/assets/pheasant';

describe('pheasant legs, tail and wingbeat', () => {
  it('opens for the power stroke and folds on recovery without changing cadence', () => {
    // The decay is negligible here; quarter-cycle samples isolate the
    // broad downward drive from the narrower upward return.
    const seconds=4,hz=9,climb=.65;
    const basePhase=(seconds*hz+1.1*(1-Math.exp(-seconds/.55)))*Math.PI*2;
    const up=pheasantWingbeat(seconds,hz,climb,-basePhase);
    const down=pheasantWingbeat(seconds,hz,climb,Math.PI-basePhase);
    expect(up.angle).toBeCloseTo(down.angle,6);
    expect(up.recovery).toBe(1);
    expect(down.recovery).toBe(0);
    for(let ms=0;ms<=1800;ms+=8) {
      const beat=pheasantWingbeat(ms/1000,hz,climb,.7);
      const burst=Math.exp(-ms/550);
      const oldAngle=.05+Math.sin((ms/1000*hz+1.1*(1-burst))*Math.PI*2+.7)*(.58+climb*.28+burst*.28);
      expect(beat.angle).toBeCloseTo(oldAngle,10);
      expect(beat.recovery).toBeGreaterThanOrEqual(0);
      expect(beat.recovery).toBeLessThanOrEqual(1);
    }
  });
  it('hangs the legs on the jump and tucks them within the first strokes', () => {
    const legs = buildPheasantLegs();
    expect(legs.attributes.color.count).toBe(legs.attributes.position.count);
    legs.computeBoundingBox();
    expect(legs.boundingBox!.min.y).toBeLessThan(-.05);
    expect(pheasantLegTuck(0)).toBeLessThan(.5);
    expect(pheasantLegTuck(700)).toBeGreaterThan(1.4);
    legs.dispose();
  });
  it('fans the tail on the climb and closes it as the bird levels', () => {
    expect(pheasantTailFan(0, false)).toBeGreaterThan(.9);
    expect(pheasantTailFan(3000, false)).toBeLessThan(.15);
    expect(pheasantTailFan(3000, true)).toBeCloseTo(.3);
  });
});
