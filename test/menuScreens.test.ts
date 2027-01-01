import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AREAS } from '../src/game/areas';
import { GROUND_SHOTS, MENU_LIGHTS, SCENE_HEIGHT, SCENE_WIDTH, sceneArea, sceneLight, TITLE_SHOT } from '../src/three/menuScenes';
import { cropFor, dogInPicture } from '../src/three/menuStage';

const root = resolve(__dirname, '..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8').replace(/\r\n/g, '\n');
const theme = read('src/three/menuTheme.css'), prep = read('src/three/preparation.ts');
const token = (name: string) => theme.match(new RegExp(`--menu-${name}:\\s*(#[0-9a-f]{6})`, 'i'))![1];
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
const contrast = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05);

describe('the look the menus share', () => {
  it('reads clearly: lettering on the dark ground, panels and the blaze sign', () => {
    for (const ground of ['ground', 'panel', 'raise']) {
      expect(contrast(rgb(token('bone')), rgb(token(ground))), ground).toBeGreaterThan(10);
      expect(contrast(rgb(token('soft')), rgb(token(ground))), ground).toBeGreaterThan(6.5);
      expect(contrast(rgb(token('brass')), rgb(token(ground))), ground).toBeGreaterThan(6.5);
    }
    expect(contrast(rgb(token('blaze-ink')), rgb(token('blaze')))).toBeGreaterThan(5.5);
    expect(contrast(rgb(token('ground')), rgb(token('bone')))).toBeGreaterThan(10);
  });
  it('keeps one family of lettering and no trace of the old cards', () => {
    for (const file of readdirSync(resolve(root, 'src/three')).filter(name => name.endsWith('.css'))) {
      const css = read(`src/three/${file}`);
      expect(css, file).not.toMatch(/georgia|iowan|palatino|--menu-serif|--menu-paper|--menu-forest/i);
      expect(css, file).not.toMatch(/eyebrow/i);
      for (const [, value] of css.matchAll(/letter-spacing:\s*(-?[\d.]+)em/g)) expect(Math.abs(Number(value)), `${file} letter-spacing`).toBeLessThanOrEqual(.05);
    }
  });
});

describe('menu scenes', () => {
  const art = (name: string) => existsSync(resolve(root, `public/art/menus3d/scenes/${name}.webp`));
  it('has a picture and its front grass for every ground at every light, and the title in three layers', () => {
    for (const ground of Object.keys(GROUND_SHOTS)) for (const light of MENU_LIGHTS) for (const layer of ['', '-front']) {
      expect(art(`${ground}-${light}${layer}`), `${ground}-${light}${layer}`).toBe(true);
    }
    for (const layer of ['', '-land', '-front']) expect(art(`title${layer}`)).toBe(true);
  });
  it('gives every ground in the game a picture, and every hour a light', () => {
    for (const area of AREAS) expect(GROUND_SHOTS[sceneArea(area.id)], area.id).toBeDefined();
    expect(['dawn', 'morning', 'noon', 'evening', 'lastlight', null].map(sceneLight)).toEqual(['dawn', 'morning', 'morning', 'evening', 'evening', 'morning']);
  });
  it('fills the window whatever its shape and puts the dog where it is wanted when the picture reaches', () => {
    for (const shot of [TITLE_SHOT, ...Object.values(GROUND_SHOTS)]) {
      const { u, v } = dogInPicture(shot);
      expect(u).toBeGreaterThan(.55); expect(u).toBeLessThan(.8);
      expect(v).toBeGreaterThan(.4); expect(v).toBeLessThan(.8);
      for (const [width, height] of [[1440, 810], [852, 393], [393, 852], [2560, 1080]]) {
        const crop = cropFor(shot, width, height, { x: .6, y: .6, zoom: 1.1 });
        expect(crop.x).toBeGreaterThanOrEqual(0); expect(crop.y).toBeGreaterThanOrEqual(0);
        expect(SCENE_WIDTH * crop.scale - crop.x).toBeGreaterThanOrEqual(width - .01);
        expect(SCENE_HEIGHT * crop.scale - crop.y).toBeGreaterThanOrEqual(height - .01);
      }
      const upright = cropFor(shot, 393, 852, { x: .5, y: .6, zoom: 1 });
      expect((u * SCENE_WIDTH * upright.scale - upright.x) / 393).toBeCloseTo(.5, 2);
    }
  });
});

describe('hunt preparation choices', () => {
  it('describes each ground beside its name and keeps closed grounds explained', () => {
    for (const cue of ['Plum thickets', 'Heavy cover', 'Big skies', 'High benches']) expect(prep).toContain(cue);
    expect(prep).toContain("if (mode === 'career' && !row.selectable) { el.classList.add('unavailable');");
    expect(prep).toContain("(row.reason ?? 'Unavailable'), 'choice-note')");
  });
  it('keeps the chosen ground in view when its page comes up', () => {
    expect(prep).toContain("scrollIntoView({ block: 'nearest', inline: 'nearest' })");
    expect(prep).toContain('onPage: revealGroundSelection');
  });
  it('explains travel where the home region is chosen', () => {
    expect(prep).toContain('The truck unlocks travel at hunter level 2; trips take two weeks. Every ground is closed until its season opens.');
  });
});
