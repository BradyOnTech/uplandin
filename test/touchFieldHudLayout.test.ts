import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const css = readFileSync(resolve(root, 'src/three/field.css'), 'utf8').replace(/\r\n/g, '\n');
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

  it('lays all dog commands in one row beside the controls at a usable target height', () => {
    const tray = ruleBody('body.touch-controls-active #touch-controls #dog-commands {');
    expect(tray).toContain('right: calc(100% + 8px);');
    expect(tray).toContain('grid-auto-flow: column;');
    expect(tray).toContain('grid-auto-columns: 58px;');
    const buttons = ruleBody('body.touch-controls-active #touch-controls #dog-commands button {');
    expect(buttons).toContain('min-height: 44px;');
    expect(buttons).toContain('width: 100%;');
    expect(buttons).toContain('white-space: normal;');
    // Upright, five commands still fit one row above the buttons.
    expect(css).toContain('grid-auto-columns: min(64px, calc((100vw - 44px) / 5));');
    // The whistle moved into the row; the hawk hunt keeps its own.
    expect(html.match(/data-action="recall"/g)).toHaveLength(2);
    expect(css).toContain('#touch-controls > .hawk-whistle { display: none; }');
  });

  it('runs the field kit as one strip that stops short of Survey and Pause', () => {
    const slim = css.slice(css.indexOf('/* The clear field:'));
    expect(slim).toContain('flex-flow: row wrap;');
    expect(slim).toContain('body.touch-controls-active .field-kit { width: calc(100vw - 184px);');
    expect(slim).toContain('body.touch-controls-active .field-kit { width: calc(100vw - 104px); }');
  });

  it('shows a tip until it is read, Reload only with a shell to load, and no arrow to a truck beside you', () => {
    expect(css).toContain(':has(#field-guidance[data-resting="true"]) { display: none; }');
    expect(css).toContain('body.touch-controls-active:has(#hunt-hud[data-loaded="true"]) #touch-controls > [data-action="reload"]');
    expect(css).toContain('#hunt-hud[data-at-truck="true"] .field-truck { display: none; }');
  });

  it('keeps the wind instrument hierarchy', () => {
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
