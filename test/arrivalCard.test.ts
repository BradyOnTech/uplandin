import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const html = readFileSync(resolve(root, 'index3d.html'), 'utf8');
const css = readFileSync(resolve(root, 'src/three/fieldMenus.css'), 'utf8');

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

  it('uses safe-area insets, thumb-sized targets and visible focus', () => {
    for (const side of ['top', 'right', 'bottom', 'left']) expect(css).toContain(`env(safe-area-inset-${side})`);
    expect(css).toMatch(/:is\(#enter-field,#hunt-menu\) \{[^}]*min-height:clamp\(52px/);
    expect(css).toMatch(/#field-arrival-review[^{]*\{[^}]*min-height:44px/);
    expect(css).toMatch(/:is\(#enter-field,#hunt-menu\):focus-visible \{[^}]*box-shadow:inset 0 0 0 3px var\(--menu-focus\)/);
    expect(css).not.toContain('animation:');
  });

  it('keeps menu text at 4.5:1 contrast over the left of the brightest scene', () => {
    const scrim = overWhite('#17110c', 0xe2 / 255);
    for (const text of ['#f7ecd8', '#cdbfa8', '#e9b45f']) expect(contrast(rgb(text), scrim), text).toBeGreaterThanOrEqual(4.5);
    expect(css).toContain('linear-gradient(90deg,#17110cf0 0,#17110ce2 30%');
  });
});
