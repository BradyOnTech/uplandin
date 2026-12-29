import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const html = readFileSync(resolve(root, 'index3d.html'), 'utf8');
const css = readFileSync(resolve(root, 'src/three/fieldJournalMenus.css'), 'utf8');
const fieldInterface = readFileSync(resolve(root, 'src/three/fieldInterface.ts'), 'utf8');

describe('field guide first-spread layout', () => {
  it('always shows one static, state-neutral pointing-dog line without live discovery claims', () => {
    const line = html.match(/<p id="field-guide-baseline"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '';
    expect(line).toContain('Pointing dog:');
    expect(line).toContain('still dog with a raised paw');
    expect(line).toContain('be walking by the time you reach the dog');
    expect(line).not.toMatch(/\b(bell|silence|silent|beeper|gps|range|distance|on point now|live)\b/i);
    expect(css).toContain('.field-guide-baseline {');
    expect(css).toContain('#field-guide-preferences { margin: 0; }');
  });

  it('keeps the Hold Look closer binding, dog commands, fallback help and habitat tip in the guide', () => {
    expect(html).toContain('<dd>Hold Look closer: study stance and tail</dd>');
    expect(html).toContain('<span class="help-or">or</span><span class="help-mouse">Middle mouse</span>');
    expect(html).toContain('On a trackpad or without mouse lock: <kbd>B</kbd> keeps you walking, <kbd>F</kbd> raises the gun, <kbd>Space</kbd> fires, drag to look and swing.');
    expect(html).toContain('class="field-tip"');
    expect(html).toContain('Commands carry as far as your whistle.');
  });

  it('lays out desktop cards in a three-column reference spread while keeping compact touch guides pages', () => {
    expect(css).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))');
    expect(css).toContain('@media (min-width: 1001px) and (min-height: 651px)');
    expect(css).toContain('#field-instructions .field-help-keys { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr))');
    expect(css).toContain('grid-template-areas: "baseline baseline" "instructions instructions" "prefs utilities"');
    expect(css).toContain('.field-guide-baseline {');
    expect(css).toContain('body.touch-controls-active #field-instructions .field-help-card.touch-instructions { display: grid; }');
  });

  it('keeps Goshawk guide bindings mode-specific and names its keyboard fallback', () => {
    expect(fieldInterface).toContain('help-goshawk-move-title');
    expect(fieldInterface).toContain('help-goshawk-hawk-title');
    expect(fieldInterface).toContain('help-goshawk-touch-move-title');
    expect(fieldInterface).toContain('help-goshawk-touch-hawk-title');
    const goshawk = fieldInterface.slice(fieldInterface.indexOf('if (this.falconry) {'), fieldInterface.indexOf('if (isFalconryPractice(location.search)) {'));
    for (const label of ['Whistle the dog', 'Slip the hawk at the flush', 'Recall the hawk', 'Follow the hawk, or return to your own eyes', 'Pick up the hawk', 'Without mouse lock: drag to look, <kbd>Space</kbd> slips the hawk.', 'Slip', 'Pick up', 'Recall hawk', 'Follow hawk']) {
      expect(goshawk).toContain(label);
    }
    expect(goshawk).not.toContain('Right mouse');
    expect(goshawk).not.toContain('Aim, fire, reload');
    expect(goshawk).not.toContain('Hold Shotgun');
  });

  it('keeps the three guide cards, field notes and preferences helper hooks intact', () => {
    expect(html.match(/class="field-help-card desktop-instructions"/g)).toHaveLength(3);
    expect(html.match(/class="field-help-card touch-instructions"/g)).toHaveLength(3);
    expect(html.match(/class="field-help-note"/g)).toHaveLength(2);
    expect(html).toContain('id="field-guide-enabled"');
    expect(html).toContain('id="field-guide-repeat"');
    expect(html).toContain('id="install-help"');
  });
});
