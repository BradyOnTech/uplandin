import { describe, expect, it } from 'vitest';
import { createGeneratedGspHead, GENERATED_COAT_MARKER } from '../src/three/dogs/generatedGspHead';
import { germanShorthairedPointerAppearance, GSP_COAT_IDS } from '../src/three/dogs/germanShorthairedPointer';
import { englishSetterAppearance, ENGLISH_SETTER_COAT_IDS } from '../src/three/dogs/englishSetter';
import { griffonAppearance } from '../src/three/dogs/griffon';

const brightVertices = (colors: ArrayLike<number>) => {
  let n = 0;
  for (let i = 0; i < colors.length; i += 3) {
    const r = colors[i], g = colors[i + 1], b = colors[i + 2];
    // The tiny eye catchlight is warm white, much redder than the coat marker.
    const glint = r > .9 && g > .75;
    if (!glint && r > .35 && g > .35 && b > .35) n++;
  }
  return n;
};

describe('generated dog coat and face detail', () => {
  it('gives the liver-and-white pointer a clean centre blaze without putting one on solid liver', () => {
    const blaze = createGeneratedGspHead('high', 'liver-white');
    const solid = createGeneratedGspHead('high', 'solid-liver');
    try {
      const a = blaze.getAttribute('color'), b = solid.getAttribute('color');
      expect(brightVertices(a.array)).toBeGreaterThan(8);
      expect(brightVertices(b.array)).toBe(0);
      // The blaze keeps the nose leather and eyes out of the white marker.
      expect(GENERATED_COAT_MARKER).toBe(0xd1cdc1);
    } finally { blaze.dispose(); solid.dispose(); }
  });

  it('keeps a warm readable iris and dark nose on every selectable coat', () => {
    for (const id of GSP_COAT_IDS) {
      const a = germanShorthairedPointerAppearance(id), eye = a.eye, nose = a.nose;
      expect(eye).not.toBe(nose);
      expect((eye >> 16) & 255).toBeGreaterThan((nose >> 16) & 255);
    }
    for (const id of ENGLISH_SETTER_COAT_IDS) {
      const a = englishSetterAppearance(id);
      expect((a.eye >> 16) & 255).toBeGreaterThan((a.nose >> 16) & 255);
      expect(a.nose).toBeLessThan(0x302820);
    }
    const g = griffonAppearance('steel-gray');
    expect((g.eye >> 16) & 255).toBeGreaterThan((g.nose >> 16) & 255);
  });
});
