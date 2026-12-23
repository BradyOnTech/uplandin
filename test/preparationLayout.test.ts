import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const css = readFileSync(resolve(root, 'src/three/preparation.css'), 'utf8');
const theme = readFileSync(resolve(root, 'src/three/menuTheme.css'), 'utf8');
const preparation = readFileSync(resolve(root, 'src/three/preparation.ts'), 'utf8');
const start = css.indexOf('/* Onboarding home region:');
const end = css.indexOf('@media (prefers-reduced-motion:reduce) {', start);
const block = start >= 0 && end > start ? css.slice(start, end) : '';
const clean = block.replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => block.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}'))?.[1] ?? '';
const token = (name: string) => theme.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1] ?? '';
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
const contrast = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05);
const blend = (fg: number[], bg: number[], a: number) => fg.map((v, i) => v * a + bg[i] * (1 - a));

describe('onboarding home region layout and gear kit readability', () => {
  it('puts the home-region rule above the cards and keeps it reachable on compact screens', () => {
    expect(block).not.toBe('');
    expect(rule('.step-dog .prep-field:has(#home-region)')).toMatch(/display:\s*flex/);
    expect(rule('.step-dog .prep-field:has(#home-region)')).toMatch(/flex-direction:\s*column/);
    expect(rule('.step-dog .prep-field:has(#home-region) > .help')).toMatch(/order:\s*2/);
    expect(rule('.step-dog .prep-field:has(#home-region) > #home-region')).toMatch(/order:\s*3/);
    expect(rule('.step-dog .region-cards .choice')).toMatch(/padding:\s*10px 12px/);
    expect(rule('.step-dog .dog-pages:has(#home-region)')).toMatch(/padding:\s*4px/);
    expect(rule('.step-dog .dog-pages:has(#home-region) :is(.choice, button, a, input, summary):focus-visible')).toMatch(/outline-offset:\s*1px/);
    expect(block).toMatch(/@media \(max-height:560px\) and \(min-width:520px\)/);
    expect(preparation).toContain('The truck unlocks travel at hunter level 2; trips take two weeks. Every ground is closed until its season opens.');
  });

  it('lifts the gear kit surface and keeps every note, row and locked choice legible on forest', () => {
    const forest = rgb(token('menu-forest'));
    expect(forest).toHaveLength(3);
    expect(rule('.step-gear .gear-kit')).toMatch(/background:#0b1d1566/);
    expect(rule('.step-gear .gear-kit')).toMatch(/box-shadow:inset 0 0 0 1px/);
    const note = rule('.step-gear .assist-note');
    expect(note).toMatch(/color:#e0e6d6/);
    expect(contrast(rgb('#e0e6d6'), forest)).toBeGreaterThanOrEqual(7);
    const help = rule('.step-gear .assist-row-help');
    expect(contrast(rgb(help.match(/color:(#[0-9a-f]{6})/i)![1]), forest)).toBeGreaterThanOrEqual(6);
    const disabledChip = rule('.step-gear .assist-chip:disabled:not(.on)');
    const chipOpacity = Number(disabledChip.match(/opacity:([0-9.]+)/)![1]);
    expect(chipOpacity).toBeGreaterThan(.42);
    expect(chipOpacity).toBeLessThan(1);
    const chipColor = rgb(disabledChip.match(/color:(#[0-9a-f]{6})/i)![1]);
    expect(contrast(blend(chipColor, forest, chipOpacity), forest)).toBeGreaterThanOrEqual(5);
    const disabledGun = rule('.step-gear .gun-cards .choice[aria-disabled=true]');
    const gunOpacity = Number(disabledGun.match(/opacity:([0-9.]+)/)![1]);
    expect(gunOpacity).toBeGreaterThan(.5);
    expect(gunOpacity).toBeLessThan(1);
    expect(contrast(blend(rgb(token('menu-paper')), forest, gunOpacity), forest)).toBeGreaterThanOrEqual(4.5);
    expect(rule('.step-gear .assist-chip:focus-visible, .step-gear .assist-switch:focus-visible')).toMatch(/outline:3px solid var\(--gold\)/);
  });

  it('scopes every new onboarding/gear rule to the dog onboarding or gear step', () => {
    const selectors = [...clean.matchAll(/(^|\n)\s*([^{}@]+)\{/g)].map(m => m[2].trim()).filter(Boolean);
    expect(selectors.length).toBeGreaterThan(10);
    const parts = (selector: string) => {
      const out: string[] = []; let depth = 0, current = '';
      for (const ch of selector) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === ',' && depth === 0) { out.push(current); current = ''; } else current += ch;
      }
      out.push(current); return out;
    };
    for (const selector of selectors) {
      for (const part of parts(selector)) expect(part.trim(), selector).toMatch(/^\.step-(dog|gear)\b/);
    }
    for (const match of clean.matchAll(/font-size:\s*([0-9.]+)px/g)) expect(Number(match[1])).toBeGreaterThanOrEqual(11);
  });
});
