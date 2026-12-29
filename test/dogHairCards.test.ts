import { describe, expect, it } from 'vitest';
import { HAIR_CARD_TILES, paintStrands } from '../src/three/dogs/dogHairCards';

describe('the strands on a ribbon of hair', () => {
  const data = paintStrands(), high = 256, wide = data.length / 4 / high, span = wide / HAIR_CARD_TILES;
  const covered = (y: number, tile: number) => { let n = 0; for (let x = 0; x < span; x++) if (data[(y * wide + tile * span + x) * 4] > 127) n++; return n / span; };
  it('leave the skin close together and thin out to nothing', () => {
    for (let tile = 0; tile < HAIR_CARD_TILES; tile++) {
      expect(covered(4, tile)).toBeGreaterThan(.7); expect(covered(150, tile)).toBeLessThan(covered(4, tile)); expect(covered(150, tile)).toBeGreaterThan(.15); expect(covered(high - 1, tile)).toBeLessThan(.06);
    }
  });
  it('never touch the edge of their own strip, so no lock wears a slice of the next', () => {
    for (let y = 0; y < high; y++) for (let tile = 0; tile < HAIR_CARD_TILES; tile++) for (const x of [0, 1, span - 2, span - 1]) expect(data[(y * wide + tile * span + x) * 4]).toBe(0);
  });
  it('are painted the same every time', () => { expect(paintStrands()).toEqual(data); });
});
