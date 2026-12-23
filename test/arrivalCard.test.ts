import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const html = readFileSync(resolve(root, 'index3d.html'), 'utf8');
const css = readFileSync(resolve(root, 'src/three/fieldMenus.css'), 'utf8');
const compact = css.slice(css.indexOf('/* ---------- Cinematic arrival'), css.indexOf('/* Arrival copy is only'));

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
const contrast = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05);
const overWhite = (hex: string, alpha: number) => rgb(hex).map(v => v * alpha + 255 * (1 - alpha));

describe('cinematic arrival card structure and layout contract', () => {
  it('puts the lower-third copy in the panel heading and Hunt details beside Enter in the footer', () => {
    const heading = html.match(/<header class="field-menu-heading">[\s\S]*?<\/header>/)?.[0] ?? '';
    for (const id of ['field-arrival-kicker', 'field-arrival-day', 'field-arrival-kit', 'field-title']) {
      expect(heading).toContain(`id="${id}"`);
    }
    const footer = html.match(/<footer class="field-menu-footer">[\s\S]*?<\/footer>/)?.[0] ?? '';
    expect(footer).toContain('id="field-arrival-review"');
    expect(footer).toContain('Hunt details');
    expect(footer).toContain('id="enter-field"');
    expect(footer).toContain('Enter the field');
    expect(html).toContain('id="field-overlay" aria-label="Field menu" role="dialog" aria-modal="true"');
  });

  it('uses safe-area insets, 44px touch targets, visible focus and no reduced-motion hazard', () => {
    for (const side of ['top', 'right', 'bottom', 'left']) expect(compact).toContain(`env(safe-area-inset-${side})`);
    expect(compact).toMatch(/#enter-field \{[^}]*min-height: 48px/);
    expect(compact).toMatch(/#field-arrival-review \{[^}]*min-height: 44px/);
    expect(compact).toContain('#enter-field:focus-visible');
    expect(compact).toContain('#field-arrival-review:focus-visible');
    expect(compact).not.toContain('animation:');
    expect(compact).not.toContain('transform:');
  });

  it('keeps arrival text and buttons at 4.5:1 contrast even over the brightest scene', () => {
    expect(compact).toContain('#0c140fc4');
    const scrim = overWhite('#0c140f', 0xc4 / 255);
    for (const text of ['#f8f1e1', '#e7cd98', '#ece5d4', '#ded7c4']) {
      expect(contrast(rgb(text), scrim), text).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(rgb('#f4eedc'), rgb('#3e4a35'))).toBeGreaterThanOrEqual(4.5);
    const secondary = overWhite('#152019', 0xc9 / 255);
    expect(contrast(rgb('#f1ead8'), secondary)).toBeGreaterThanOrEqual(4.5);
    expect(compact).toContain('color: #f8f1e1');
    expect(compact).toContain('color: #f4eedc');
  });
});
