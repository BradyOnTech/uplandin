import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const css = readFileSync(resolve(root, 'src/three/field.css'), 'utf8');
const html = readFileSync(resolve(root, 'index3d.html'), 'utf8');

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|\\n)${escaped}`, 'g');
  const matches = [...css.matchAll(pattern)];
  expect(matches.length, `missing ${selector}`).toBeGreaterThan(0);
  const match = matches[matches.length - 1];
  const start = match.index! + (match[0].startsWith('\n') ? 1 : 0);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

describe('touch field HUD and control layout', () => {
  it('keeps the HUD as the existing lightweight wrapper and controls without adding panels', () => {
    expect(html.match(/id="hunt-hud"/g)).toHaveLength(1);
    expect(html.match(/id="touch-controls"/g)).toHaveLength(1);
    expect(html.match(/id="dog-commands"/g)).toHaveLength(1);
    expect(html).toContain('id="first-hunt-guide"');
    expect(html).toContain('id="field-caption"');
    expect(html).toContain('id="dog-callout"');
    // The wrapper stays non-interactive so it cannot intercept a thumb drag.
    expect(ruleBody('#hunt-hud {')).toContain('pointer-events: none;');
  });

  it('lays all dog commands in one row above the controls at a usable target height', () => {
    const tray = ruleBody('body.touch-controls-active #touch-controls #dog-commands {');
    expect(tray).toContain('left: 0;');
    expect(tray).toContain('right: 0;');
    expect(tray).toContain('width: auto;');
    expect(tray).toContain('grid-template-columns: repeat(3, minmax(0, 1fr));');
    expect(tray).toContain('gap: 6px;');
    const buttons = ruleBody('body.touch-controls-active #touch-controls #dog-commands button {');
    expect(buttons).toContain('min-height: 48px;');
    expect(buttons).toContain('width: 100%;');
    expect(buttons).toContain('white-space: normal;');
    // Existing tray anchoring above the control cluster is retained.
    expect(ruleBody('#dog-commands {').replace(/\s+/g, ' ')).toMatch(/bottom:\s*calc\(100% \+ 8px\);/);
  });

  it('narrows the left HUD kit on compact landscape screens so it clears the centre and controls', () => {
    expect(css).toContain('@media (orientation: landscape) and (max-width: 700px) and (max-height: 400px)');
    expect(css).toContain('width: clamp(212px, calc(100vw - 300px), 288px);');
    expect(css).toContain('@media (orientation: landscape) and (max-height: 340px)');
    expect(css).toContain('width: clamp(206px, calc(100vw - 300px), 268px);');
    // The 844x390 landscape frame stays on the established 300px kit width.
    const compactOnly = css.slice(css.indexOf('/* Touch HUD/control usability pass'));
    expect(compactOnly).not.toContain('max-width: 844px');
  });

  it('lets the wind instrument wrap an optional forecast token without changing its base hierarchy', () => {
    const instrument = ruleBody('body.touch-controls-active .field-instrument {');
    expect(instrument).toContain('flex-wrap: wrap;');
    expect(instrument).toContain('row-gap: 4px;');
    expect(css).toContain('.field-instrument {\n  display: inline-flex;');
    expect(css).toContain('max-width: 100%;');
  });

  it('drops the stray status separator and keeps focus rings off the game canvas only', () => {
    expect(html).not.toContain('field-status-rule');
    expect(css).not.toContain('.field-status-rule');
    expect(css).toMatch(/#game3d:focus,#game3d:focus-visible\s*\{\s*outline:none;\s*\}/);
    expect(css).toContain('button:focus-visible,select:focus-visible,a:focus-visible { outline:2px solid var(--gold); outline-offset:4px; }');
    expect(css).toContain('#field-map-canvas:focus-visible { outline:3px solid #385d63; outline-offset:-4px; }');
  });

  it('keeps safe-area insets and reduced-motion gating in the shared field stylesheet', () => {
    for (const inset of ['env(safe-area-inset-left)', 'env(safe-area-inset-right)', 'env(safe-area-inset-bottom)', 'env(safe-area-inset-top)']) {
      expect(css).toContain(inset);
    }
    expect(css).toContain(':root[data-reduced-motion="reduce"] #dog-locator');
    expect(css).toContain(':root:not([data-reduced-motion="full"]) #dog-locator');
  });
});
