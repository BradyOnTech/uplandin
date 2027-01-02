import { describe, expect, it } from 'vitest';
import { groundBrush, groundShown, uncovered, wrapped, type Span } from '../src/three/paintedGround';

const SIDE = 64;
const length = ([from, to]: Span) => to - from;

describe('painted ground', () => {
  it('cuts a run of texels where its square repeats, on either side of the origin', () => {
    expect(wrapped([0, 64], SIDE)).toEqual([{ from: 0, to: 64, at: 0 }]);
    for (const [from, to] of [[-32, 32], [-200, -136], [50, 66], [127, 129], [-1, 1]] as Span[]) {
      const pieces = wrapped([from, to], SIDE);
      expect(pieces[0].from).toBe(from); expect(pieces.at(-1)!.to).toBe(to);
      pieces.forEach((piece, i) => {
        expect(piece.at).toBe((piece.from % SIDE + SIDE) % SIDE);
        expect(piece.at + piece.to - piece.from).toBeLessThanOrEqual(SIDE);
        if (i) expect(piece.from).toBe(pieces[i - 1].to);
      });
    }
  });

  it('holds the right ground everywhere after any walk, painting only what came into reach', () => {
    // Each place in the square remembers which texel of the world was last painted there.
    const square = Array.from({ length: SIDE * SIDE }, () => '');
    const paint = ([xs, ys]: [Span, Span]) => {
      for (const x of wrapped(xs, SIDE)) for (const y of wrapped(ys, SIDE)) for (let i = x.from; i < x.to; i++) for (let j = y.from; j < y.to; j++)
        square[(y.at + j - y.from) * SIDE + x.at + i - x.from] = `${i},${j}`;
    };
    let was: [number, number] | null = null;
    for (const now of [[0, 0], [16, 0], [16, -16], [0, -32], [-48, -32], [-32, 16], [400, 16], [384, 32]] as [number, number][]) {
      const strips = uncovered(was, now, SIDE); strips.forEach(paint);
      if (was && Math.abs(now[0] - was[0]) + Math.abs(now[1] - was[1]) === 16) expect(strips.reduce((sum, [x, y]) => sum + length(x) * length(y), 0)).toBe(16 * SIDE);
      for (let i = now[0] - 32; i < now[0] + 32; i++) for (let j = now[1] - 32; j < now[1] + 32; j++)
        if (square[((j % SIDE + SIDE) % SIDE) * SIDE + (i % SIDE + SIDE) % SIDE] !== `${i},${j}`) throw new Error(`stale ground at ${i},${j} after walking to ${now}`);
      was = now;
    }
  });

  it('paints nothing for a hunter who stands still', () => { expect(uncovered([16, 32], [16, 32], SIDE)).toEqual([]); });

  it('paints with the ground\'s own shader, and shows it without', () => {
    const plain = '#include <common>\nvoid main() {\n#include <color_fragment>\n#include <alphamap_fragment>\n#include <lights>\n}';
    const own = `#define A\n#define B 2\n${plain.replace('#include <color_fragment>', 'diffuseColor.rgb = soil();')}`;
    const brush = groundBrush(own);
    expect(brush).toContain('soil()'); expect(brush.indexOf('return;')).toBeLessThan(brush.indexOf('#include <lights>'));
    const shown = groundShown(plain, own);
    expect(shown.startsWith('#define A\n#define B 2\n')).toBe(true); expect(shown).toContain('uplandGroundPaint('); expect(shown).not.toContain('soil()');
    expect(() => groundBrush('void main() {}')).toThrow();
  });
});
