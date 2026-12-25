import { ShaderLib } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { crownsAreBare, openBareCrown } from '../src/three/bareCrown';
import { FIELD } from '../src/three/fieldConditions';

const before = FIELD[27];
afterEach(() => { FIELD[27] = before; });

describe('winter crowns', () => {
  it('stop throwing solid shadows only once the leaves are down', () => {
    FIELD[27] = 0; expect(crownsAreBare()).toBe(false);
    FIELD[27] = .4; expect(crownsAreBare()).toBe(false);
    FIELD[27] = 1; expect(crownsAreBare()).toBe(true);
  });

  it('open a plain crown at the twigs, after its position and before its light', () => {
    const shader = { vertexShader: ShaderLib.lambert.vertexShader, fragmentShader: ShaderLib.lambert.fragmentShader };
    openBareCrown(shader);
    expect(shader.vertexShader).toMatch(/varying vec3 vCrownAt;[\s\S]*vCrownAt = position/);
    const cut = shader.fragmentShader.indexOf('crownGap(vCrownAt, vViewPosition');
    expect(cut).toBeGreaterThan(shader.fragmentShader.indexOf('#include <color_fragment>'));
    expect(shader.fragmentShader.indexOf('crownSky')).toBeGreaterThan(cut);
    // The helper is compiled before the chunk that declares vViewPosition.
    const helper = shader.fragmentShader.slice(shader.fragmentShader.indexOf('float crownGap('), shader.fragmentShader.indexOf('void main'));
    expect(helper.slice(0, helper.indexOf('#include'))).not.toContain('vViewPosition');
  });
});
