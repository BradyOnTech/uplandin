import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const css = readFileSync(resolve(root, 'src/three/preparation.css'), 'utf8');
const prep = readFileSync(resolve(root, 'src/three/preparation.ts'), 'utf8');
const home = readFileSync(resolve(root, 'src/three/home.ts'), 'utf8');
const picker = css.slice(css.indexOf('/* Ground picker: the four installed ground paintings'));

describe('ground picker cards', () => {
  it('reuses the four canonical Home ground cues on the featured cards', () => {
    for (const cue of ['Plum thickets & covey rises', 'Heavy cover & close flushes', 'Big skies & open country', 'High benches & rimrock']) {
      expect(home).toContain(cue);
      expect(prep).toContain(cue);
    }
    expect(prep).toContain("const cue = featured ? GROUND_CARD_CUES[row.area.id] : undefined;");
    expect(prep).toContain("if (cue) el.append(node('span', cue, 'ground-cue'));");
  });

  it('uses the full ground row width and avoids an empty fifth track', () => {
    expect(picker).toMatch(/\.ground-row\s*\{\s*grid-template-columns:\s*minmax\(0,1fr\);/);
    expect(picker).toContain('.ground-row:has(> .ground-more) { grid-template-columns:minmax(0,1fr) minmax(128px,.22fr); }');
    expect(picker).toContain('.ground-cards { grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; }');
    expect(picker).toMatch(/@media \(max-width:899px\)[\s\S]*?\.ground-cards \{ grid-template-columns:repeat\(2,minmax\(0,1fr\)\); gap:8px; \}/);
    expect(picker).toMatch(/\.ground-row, \.ground-row:has\(> \.ground-more\) \{ grid-template-columns:minmax\(0,1fr\); \}/);
  });

  it('frames larger dog crops and keeps region/cue/home/season details visible', () => {
    expect(picker).toContain('.ground-thumb { width:100%; height:auto; max-height:none; aspect-ratio:1 / 1; border-radius:10px; }');
    expect(picker).toContain('.ground-thumb-art { object-position:50% 50%; }');
    for (const id of ['quail-fields', 'pheasant-coverts', 'sharptail-prairie', 'chukar-ridge']) {
      expect(picker).toContain(`#prep-area-${id} .ground-thumb-art { object-position:`);
    }
    expect(picker).toContain('.ground-cards .choice-head small { display:block;');
    expect(picker).toMatch(/\.ground-cue \{ display:block;/);
    expect(picker).toMatch(/@media \(max-height:560px\) and \(min-width:520px\)[\s\S]*?\.ground-cards \.choice \{ padding:5px 5px 6px; gap:4px; \}/);
    expect(prep).toContain("detail.id = 'prep-ground-detail';");
    expect(prep).not.toContain("detail.id = 'prep-ground-panel';");
    expect(picker).toMatch(/\.ground-cards \.choice:has\(\.tag,\.choice-note\) \.ground-cue \{ display:none; \}/);
  });

  it('extends compact landscape chrome to short phone widths and keeps selected cards in view', () => {
    expect(css).toContain('@media (max-height:560px) and (min-width:520px)');
    expect(css).toContain('@media (max-height:560px) and (min-width:520px) and (max-width:699px)');
    expect(css).toContain('@media (max-height:340px) and (min-width:520px) and (max-width:699px)');
    expect(css).toContain('@media (max-width:420px) and (max-height:720px)');
    expect(prep).toContain(".ground-row:not(.fit-off) #prep-area .choice[aria-checked=\"true\"]");
    expect(prep).toContain("scrollIntoView({ block: 'nearest', inline: 'nearest' })");
    expect(prep).toContain('onPage: revealGroundSelection');
    expect(css).toContain('.step-dog .dog-stage-poses .segmented { display:grid; grid-template-columns:repeat(2,minmax(0,1fr));');
    expect(css).toContain('.step-dog .breed-cards .choice-head strong { font-size:12.5px; line-height:1.15; }');
    expect(css).toContain('.day-conditions { grid-template-columns:repeat(2,minmax(0,1fr)) !important; gap:8px; }');
  });

  it('preserves choice semantics, closed notes and disabled locked cards', () => {
    expect(prep).toContain("disabled: mode === 'quick' && !row.selectable");
    expect(prep).toContain("if (mode === 'career' && !row.selectable) { el.classList.add('unavailable'); el.append(node('span', row.reason ?? 'Unavailable', 'choice-note')); }");
    expect(prep).toContain("radioGroup({ id: 'prep-area', label: 'Featured grounds', value: areaId, className: 'ground-cards'");
    expect(prep).toContain("more.id = 'prep-more-ground'");
    expect(css).toContain('.ground-cards .choice.unavailable .ground-thumb { filter:grayscale(.7) brightness(.8); }');
    expect(css).toContain(':focus-visible { outline:3px solid var(--gold); outline-offset:3px; }');
  });
});
