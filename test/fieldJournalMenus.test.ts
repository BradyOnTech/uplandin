import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FieldInterface } from '../src/three/fieldInterface';

const root = resolve(__dirname, '..');
const html = readFileSync(resolve(root, 'index3d.html'), 'utf8');
const css = readFileSync(resolve(root, 'src/three/fieldJournalMenus.css'), 'utf8');

afterEach(() => vi.unstubAllGlobals());

describe('field journal menu structure', () => {
  it('keeps one primary hunt block so pause and arrival cannot split dog, gear, challenge or End hunt', () => {
    const panel = html.match(/<section id="field-panel-hunt"[\s\S]*?<\/section>\s*<section id="field-panel-settings"/)?.[0] ?? '';
    expect(panel).toContain('<div id="field-hunt-primary" class="field-hunt-primary">');
    const primary = panel.slice(panel.indexOf('id="field-hunt-primary"'));
    const order = ['field-dog', 'shotgun-options', 'challenge-options', 'field-journal-open', 'mobile-hunt-actions'];
    for (const id of order) expect(primary).toContain(`id="${id}"`);
    expect(order.map(id => primary.indexOf(`id="${id}"`))).toEqual([...order.map(id => primary.indexOf(`id="${id}"`))].sort((a, b) => a - b));
    expect(panel.indexOf('id="field-hunt-primary"')).toBeLessThan(panel.indexOf('class="field-session-strip"'));
    expect(css).toContain('grid-template-areas: "dog shotgun" "session challenge"');
    expect(css).toContain('grid-template-areas: "dog shotgun challenge" "session session session"');
  });

  it('leaves a dedicated report pager outside the copy and fixed primary actions', () => {
    expect(html.match(/id="hunt-summary-pager"/g)).toHaveLength(1);
    const content = html.indexOf('id="hunt-summary-content"');
    const pager = html.indexOf('id="hunt-summary-pager"');
    const actions = html.indexOf('class="hunt-summary-actions"');
    expect(content).toBeLessThan(pager);
    expect(pager).toBeLessThan(actions);
    expect(html).toContain('id="hunt-again"');
    expect(html).toContain('id="hunt-menu"');
    expect(css).toContain('.field-notes-core');
    expect(css).toContain('.field-notes-story');
    expect(css).toContain('#hunt-summary-copy.fit-tight');
    expect(css).toContain('overflow-y: auto');
  });

  it('replaces the live legend with grouped desktop and touch key bindings in the field guide', () => {
    expect(html).toContain('<div id="field-instructions" tabindex="0" role="region" aria-label="Controls and fieldcraft">');
    for (const key of ['W', 'A', 'S', 'D', 'Shift', 'Esc', 'Q', 'Z', 'X', 'C', 'V', 'G', 'F', 'Space', 'R']) {
      expect(html).toContain(`<kbd>${key}</kbd>`);
    }
    for (const mouse of ['Mouse', 'Middle mouse', 'Right mouse', 'Left mouse']) expect(html).toContain(mouse);
    expect(html).toContain('class="field-help-card touch-instructions"');
    expect(html).toContain('Hold Shotgun');
    expect(html).toContain('Dog ▸');
    expect(css).toContain('body.touch-controls-active #field-instructions .field-help-card.touch-instructions { display: grid; }');
    expect(css).toContain('#field-instructions.fit-tight');
  });

  it('gives every element in the 3D page a unique id so menu, pager and field hooks cannot collide', () => {
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    expect(duplicates).toEqual([]);
  });
});

describe('deferred menu pager measurement', () => {
  it('refreshes now and once after layout settles, and tolerates a menu without a pager', () => {
    const refresh = vi.fn();
    const callbacks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { callbacks.push(callback); return callbacks.length; }));
    const ui = Object.assign(Object.create(FieldInterface.prototype), { menuPager: { refresh } }) as { settlePager(): void };
    ui.settlePager();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(callbacks).toHaveLength(1);
    callbacks[0](16);
    expect(refresh).toHaveBeenCalledTimes(2);
    const none = Object.create(FieldInterface.prototype) as { settlePager(): void; menuPager: unknown };
    none.menuPager = null;
    expect(() => none.settlePager()).not.toThrow();
  });

  it('waits for an animation frame only when the platform provides one', () => {
    const refresh = vi.fn();
    vi.stubGlobal('requestAnimationFrame', undefined);
    const ui = Object.assign(Object.create(FieldInterface.prototype), { menuPager: { refresh } }) as { settlePager(): void };
    expect(() => ui.settlePager()).not.toThrow();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
