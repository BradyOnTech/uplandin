import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Condition } from '../src/game/conditions';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import type { Ctx } from '../src/three/engine';
import { AUTHORED_WIND, weatherLook, weatherSpec } from '../src/three/fieldConditions';
import { fieldTimeOfDay, type TimeOfDay, type TodSpec } from '../src/three/palette';
import { GROUND_DETAIL_GLSL, GROUND_DETAIL_STYLES, groundDetailStyle } from '../src/three/groundKit/groundDetail';
import { coverSurfaceDeclarations, coverSurfaceFragment, coverSurfaceUniforms } from '../src/three/groundKit/coverSurface';
import { coverMapFor } from '../src/three/groundKit/coverRecipes';
import { groundKitColors, groundKitStyle, groundKitSurface } from '../src/three/groundKit/groundKit';
import { kitMatGeometry, meadowMassGeometry, meadowTuftGeometry } from '../src/three/groundKit/kitGeometry';
import { PheasantCoverSystem } from '../src/three/subsystems/pheasantCover';
import { GroundWeather, groundCloudShade, type GroundWeatherWrite } from '../src/three/subsystems/groundWeather';

describe('shared tactile ground detail', () => {
  it('gives every core ground its own bounded detail weights and dry-stem tint', () => {
    const areas = ['quail-fields', 'pheasant-coverts', 'sharptail-prairie', 'chukar-ridge'];
    const tints = new Set<number>();
    for (const area of areas) {
      const style = groundDetailStyle(area);
      expect(style).toBe(GROUND_DETAIL_STYLES[area]);
      expect(groundDetailStyle(area)).toEqual(style);
      for (const weight of [style.grain, style.litter, style.pebbles, style.mottle]) {
        expect(Number.isFinite(weight)).toBe(true);
        expect(weight).toBeGreaterThan(.25);
        expect(weight).toBeLessThan(1.5);
      }
      tints.add(style.tint);
    }
    expect(tints.size).toBe(4);
    // Distinct roles: Quail granules/litter, Cattail chopped residue, Chukar
    // pebbles over sparse straw, Sharptail an even cured sward.
    expect(GROUND_DETAIL_STYLES['pheasant-coverts'].litter).toBeGreaterThan(GROUND_DETAIL_STYLES['chukar-ridge'].litter);
    expect(GROUND_DETAIL_STYLES['chukar-ridge'].pebbles).toBeGreaterThan(GROUND_DETAIL_STYLES['pheasant-coverts'].pebbles);
    expect(GROUND_DETAIL_STYLES['quail-fields'].grain).toBeGreaterThan(.9);
    expect(groundDetailStyle('unknown-property')).toEqual(groundDetailStyle(''));
  });

  it('uses no reserved GLSL ES identifiers in the shared terrain shader pieces', () => {
    // GLSL ES reserves words such as `patch`, `sample`, `common`, `active`
    // and `filter` for future use. Chromium rejects `patch` outright, which
    // breaks every terrain material that embeds this shared block.
    const reserved = ['asm','class','union','enum','typedef','template','this','packed','goto','switch','default',
      'inline','noinline','volatile','public','static','extern','external','interface','long','short','double','half',
      'fixed','unsigned','superp','input','output','hvec2','hvec3','hvec4','dvec2','dvec3','dvec4','fvec2','fvec3','fvec4',
      'filter','sizeof','cast','namespace','using','patch','sample','subroutine','common','partition','active','resource',
      'near','far','precise','flat','smooth','centroid','layout','coherent','restrict','readonly','writeonly'];
    const pattern = new RegExp(`\\b(?:${reserved.join('|')})\\b`, 'g');
    for (const [name, source] of [['groundDetail', GROUND_DETAIL_GLSL], ['cover declarations', coverSurfaceDeclarations(true)],
      ['cover fragment', coverSurfaceFragment(true)]] as const) {
      // Comments are stripped first so prose such as "near camera" is fine.
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code.match(pattern), `${name} uses a reserved GLSL ES identifier`).toBeNull();
    }
  });

  it('adds no sampler and stays pixel-filtered: the shared board keeps its texture reads', () => {
    expect(GROUND_DETAIL_GLSL).not.toContain('sampler2D');
    expect(GROUND_DETAIL_GLSL).not.toContain('texture2D');
    expect(GROUND_DETAIL_GLSL).toContain('float resolved = 1.0 - smoothstep');
    expect(GROUND_DETAIL_GLSL).toContain('vec3 groundDetail(');
    expect(coverSurfaceDeclarations(false).match(/uniform sampler2D/g)).toHaveLength(1);
    expect(coverSurfaceDeclarations(true).match(/uniform sampler2D/g)).toHaveLength(2);
    // One call, after the cover-map/ground mix, so it never touches plant
    // instances or changes the floor-to-canopy band structure.
    const fragment = coverSurfaceFragment(true);
    expect(fragment.match(/groundDetail\(/g)).toHaveLength(1);
    // The relief reads the scene's own sun, after the colour detail.
    expect(fragment.indexOf('groundDetail(coverBase')).toBeLessThan(fragment.indexOf('groundRelief(detailP'));
    expect(fragment).toContain('#if NUM_DIR_LIGHTS > 0');
    expect(fragment.indexOf('coverBase')).toBeLessThan(fragment.indexOf('groundDetail(coverBase'));
    expect(fragment).toContain('uGroundDetail');
    expect(fragment).toContain('uGroundTint');
  });

  it('binds per-ground detail uniforms on the kit terrain surface for all three ground-kit properties', () => {
    for (const areaId of ['quail-fields', 'pheasant-coverts', 'sharptail-prairie']) {
      const landscape = new LandscapeModel(getArea(areaId), 'south-gate');
      expect(groundKitStyle(areaId, null)).toBe('masses');
      const field = groundKitColors(landscape)!, style = groundDetailStyle(areaId);
      const uniforms = coverSurfaceUniforms(field, [10, 70], style);
      expect(uniforms.uGroundDetail.value).toBeInstanceOf(THREE.Vector4);
      expect(uniforms.uGroundDetail.value.toArray()).toEqual([style.grain, style.litter, style.pebbles, style.mottle]);
      expect(uniforms.uGroundTint.value).toBeInstanceOf(THREE.Color);
      const tint = new THREE.Color(style.tint);
      expect(uniforms.uGroundTint.value.r).toBeCloseTo(tint.r, 6);
      expect(uniforms.uGroundTint.value.g).toBeCloseTo(tint.g, 6);
      const surface = groundKitSurface(landscape, 'high')!;
      expect(surface.fragment).toContain('groundDetail(coverBase');
      expect(surface.declarations).toContain('uniform vec4 uGroundDetail;');
      expect(surface.declarations).toContain('uniform vec3 uGroundTint;');
      // A coarse far field still uses the same uniform layout and shader.
      const lite = groundKitSurface(landscape, 'lite')!;
      expect(lite.fragment.length).toBe(surface.fragment.length);
      expect(lite.uniforms.uGroundDetail.value.toArray()).toEqual(uniforms.uGroundDetail.value.toArray());
      expect(coverMapFor(landscape)).toBeDefined();
    }
  });
});

describe('tactile ground-cover silhouettes', () => {
  const stats = (geometry: THREE.BufferGeometry) => {
    const p = geometry.getAttribute('position');
    let minY = Infinity, maxY = -Infinity, maxR = 0, roots = 0;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y); maxR = Math.max(maxR, Math.hypot(x, z));
      if (y <= .008) roots++;
    }
    return { triangles: p.count / 3, minY, maxY, maxR, roots };
  };

  it('turns the basal mat into paired low curved cushions instead of four sharp radial spikes', () => {
    for (const clusters of [4, 6]) {
      const geometry = kitMatGeometry(clusters), info = stats(geometry), p = geometry.getAttribute('position');
      expect(info.triangles).toBe(clusters * 4);
      expect(info.minY).toBeGreaterThanOrEqual(0);
      expect(info.maxY).toBeGreaterThan(.6); expect(info.maxY).toBeLessThan(1.05);
      expect(info.maxR).toBeLessThan(1.05);
      // Each two-triangle low blade tapers from a broad root pair to a
      // still-visible narrow tip pair; no one-triangle needle spikes.
      let tapered = 0;
      for (let i = 0; i < p.count; i += 6) {
        const baseW = Math.hypot(p.getX(i) - p.getX(i + 1), p.getZ(i) - p.getZ(i + 1));
        const tipW = Math.hypot(p.getX(i + 2) - p.getX(i + 5), p.getZ(i + 2) - p.getZ(i + 5));
        if (tipW > .001 && tipW < baseW * .4) tapered++;
      }
      expect(tapered).toBe(clusters * 2);
      geometry.dispose();
    }
  });

  it('builds meadow tufts from distributed sub-clumps, with drooping outer blades and filler leaves', () => {
    const high = meadowTuftGeometry(8), lite = meadowTuftGeometry(6);
    const a = stats(high), b = stats(lite);
    expect(a.triangles).toBe(31); expect(b.triangles).toBe(24);
    expect(a.minY).toBeGreaterThanOrEqual(0); expect(a.maxY).toBeGreaterThan(.8); expect(a.maxY).toBeLessThan(1.1);
    expect(a.roots).toBeGreaterThan(24); // many rooted blades/fillers, not one 8-blade crown
    expect(a.maxR).toBeGreaterThan(.42); expect(a.maxR).toBeLessThan(1.1);
    const pa = high.getAttribute('position'), pb = lite.getAttribute('position'), again = meadowTuftGeometry(8);
    expect(Array.from(pa.array)).toEqual(Array.from(again.getAttribute('position').array));
    expect(pb.count).toBeLessThan(pa.count);
    high.dispose(); lite.dispose(); again.dispose();
  });

  it('keeps the mid-distance meadow mass broad, soft and within its old-or-better triangle budget', () => {
    const six = meadowMassGeometry(6), seven = meadowMassGeometry(7);
    const s = stats(six), t = stats(seven);
    expect(s.triangles).toBe(40); expect(t.triangles).toBe(44);
    expect(s.maxY).toBeGreaterThan(.75); expect(s.maxY).toBeLessThan(1.1);
    expect(s.minY).toBeGreaterThanOrEqual(-.03);
    expect(s.maxR).toBeGreaterThan(.9); expect(s.maxR).toBeLessThan(1.25);
    // Outer blades leave a single radial ring: their rooted vertices span
    // several independent azimuths spread across a broad footprint.
    const p = six.getAttribute('position');
    let low = 0, high = 0;
    for (let i = 0; i < p.count; i++) { if (p.getY(i) < .02) low++; if (p.getY(i) > .48) high++; }
    expect(low).toBeGreaterThanOrEqual(16); expect(high).toBeGreaterThanOrEqual(16);
    six.dispose(); seven.dispose();
  });
});

describe('live weather on ground and grass light', () => {
  it('keeps the authored clear day identical and clears sun drench and dapple under rain and snow', () => {
    const areas = ['quail-fields', 'pheasant-coverts', 'sharptail-prairie', 'chukar-ridge'];
    const tods: TimeOfDay[] = ['dawn', 'morning', 'noon', 'evening', 'lastlight'];
    for (const area of areas) for (const tod of tods) {
      const raw = fieldTimeOfDay(area, tod);
      const clear = weatherSpec(raw, 'mild', AUTHORED_WIND);
      const clearGate = Math.max(0, Math.min(1, (clear.sunElevation - 15) / 20));
      expect(clear.groundSunK).toBe(raw.groundSunK);
      expect(clear.groundSunEmit).toBe(raw.groundSunEmit);
      expect(groundCloudShade(clear, 0)).toBeCloseTo(raw.cloudAmount * clearGate, 10);
      if (clearGate === 0) continue;
      const clearShade = groundCloudShade(clear, 0);
      for (const condition of ['rain', 'snow'] as const) {
        const wet = weatherSpec(raw, condition, AUTHORED_WIND), overcast = weatherLook(condition).overcast;
        expect(wet.groundSunK).toBeCloseTo(raw.groundSunK * (1 - overcast), 12);
        expect(wet.groundSunEmit).toBeCloseTo(raw.groundSunEmit * (1 - overcast), 12);
        expect(wet.groundSunK).toBeLessThanOrEqual(raw.groundSunK);
        expect(groundCloudShade(wet, overcast)).toBeLessThan(clearShade);
        if (condition === 'rain') expect(groundCloudShade(wet, overcast)).toBeLessThan(clearShade * .5);
      }
    }
  });

  it('refreshes condition and hour without stale uniforms and eases a wind front smoothly', () => {
    const state = { condition: 'mild' as Condition, wind: 0, windStrength: 'breezy' as 'breezy' | 'strong' | 'calm' };
    const hunt = { condition: () => state.condition, huntState: () => state };
    const ctx = {
      time: 0,
      get: (id: string) => { if (id === 'hunt3d') return hunt; throw new Error(id); },
    } as unknown as Ctx;
    const written: { spec: TodSpec; overcast: number; tod: TimeOfDay }[] = [];
    const write: GroundWeatherWrite = (spec, overcast, tod) => written.push({ spec, overcast, tod });
    const weather = new GroundWeather();
    weather.start('sharptail-prairie', 'morning', write);
    expect(written).toHaveLength(1);
    expect(written[0].overcast).toBe(0);
    const clear = fieldTimeOfDay('sharptail-prairie', 'morning');
    expect(written[0].spec.groundSunK).toBe(clear.groundSunK);
    expect(written[0].spec.groundSunEmit).toBe(clear.groundSunEmit);
    const clearShade = groundCloudShade(written[0].spec, 0);

    // First live frame seeds the breeze without rewriting; steady frames do
    // no weather-spec or uniform work at all.
    weather.update(ctx, 'morning', 1 / 60, write);
    for (let i = 0; i < 10; i++) { ctx.time += 1 / 60; weather.update(ctx, 'morning', 1 / 60, write); }
    expect(written).toHaveLength(1);

    // An overcast day takes effect on the next frame: zero drench/emissive,
    // and no clear-sky dapple growing under the deck.
    state.condition = 'rain';
    ctx.time += 1 / 60;
    weather.update(ctx, 'morning', 1 / 60, write);
    expect(written).toHaveLength(2);
    const rain = written[1];
    expect(rain.overcast).toBe(weatherLook('rain').overcast);
    expect(rain.spec.groundSunK).toBeCloseTo(clear.groundSunK * (1 - weatherLook('rain').overcast), 12);
    expect(rain.spec.groundSunEmit).toBeCloseTo(clear.groundSunEmit * (1 - weatherLook('rain').overcast), 12);
    expect(groundCloudShade(rain.spec, rain.overcast)).toBeLessThan(clearShade * .4);
    weather.update(ctx, 'morning', 1 / 60, write);
    expect(written).toHaveLength(2);

    // A later hour re-keys with that same overcast day rather than restoring
    // the clear-day horizon grade.
    weather.setTod(ctx, 'lastlight', write);
    expect(written).toHaveLength(3);
    expect(written[2].tod).toBe('lastlight');
    expect(written[2].spec.sunAzimuth).toBe(fieldTimeOfDay('sharptail-prairie', 'lastlight').sunAzimuth);
    expect(written[2].spec.groundSunK).toBeCloseTo(fieldTimeOfDay('sharptail-prairie', 'lastlight').groundSunK * (1 - weatherLook('rain').overcast), 12);
    expect(written[2].spec.groundSunEmit).toBeCloseTo(fieldTimeOfDay('sharptail-prairie', 'lastlight').groundSunEmit * (1 - weatherLook('rain').overcast), 12);

    // Clearing again restores the authored mild morning without any stale
    // overcast scalar, then a passing front eases cloud/dapple cover.
    state.condition = 'mild';
    weather.setTod(ctx, 'morning', write);
    expect(written).toHaveLength(4);
    expect(written[3].overcast).toBe(0);
    expect(written[3].spec.groundSunK).toBe(clear.groundSunK);
    expect(written[3].spec.groundSunEmit).toBe(clear.groundSunEmit);
    expect(groundCloudShade(written[3].spec, 0)).toBeCloseTo(clearShade, 10);

    state.windStrength = 'strong';
    const targetShade = groundCloudShade(weatherSpec(clear, 'mild', 1), 0);
    expect(targetShade).toBeGreaterThan(clearShade);
    ctx.time += 1 / 60;
    weather.update(ctx, 'morning', 1 / 60, write);
    expect(written).toHaveLength(5);
    const firstStep = groundCloudShade(written[4].spec, 0);
    expect(firstStep).toBeGreaterThan(clearShade);
    expect(firstStep).toBeLessThan(clearShade + (targetShade - clearShade) * .1);

    // A paused frame does not pull the transition forward.
    weather.update(ctx, 'morning', 0, write);
    expect(written).toHaveLength(5);

    for (let i = 0; i < 240; i++) { ctx.time += 1 / 60; weather.update(ctx, 'morning', 1 / 60, write); }
    expect(groundCloudShade(written[written.length - 1].spec, 0)).toBeCloseTo(targetShade, 10);
    const settled = written.length;
    ctx.time += 1 / 60;
    weather.update(ctx, 'morning', 1 / 60, write);
    expect(written).toHaveLength(settled);
  });
});

describe('live passing-front wind in pheasant cover', () => {
  it('follows the live hunt wind smoothly rather than keeping its launch snapshot', () => {
    const landscape = new LandscapeModel(getArea('pheasant-coverts'));
    const state = { wind: 0, windStrength: 'breezy' as 'breezy' | 'strong' | 'calm' };
    const ctx = {
      scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), quality: 'lite', time: 0,
      events: new EventTarget(), get: () => ({ dogCount: () => 0, huntState: () => state }),
    } as unknown as Ctx;
    const cover = new PheasantCoverSystem(landscape);
    cover.init(ctx);
    const mesh = ctx.scene.children.find(child => child instanceof THREE.InstancedMesh) as THREE.InstancedMesh;
    const shader = { vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader, uniforms: {} } as unknown as THREE.WebGLProgramParametersWithUniforms;
    (mesh.material as THREE.MeshLambertMaterial).onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    const dir = shader.uniforms.uPheasantWindDirection.value as THREE.Vector2;
    const strength = shader.uniforms.uPheasantWindStrength as { value: number };
    expect(dir.x).toBeCloseTo(1); expect(dir.y).toBeCloseTo(0); expect(strength.value).toBeCloseTo(1);
    // A front turns the wind toward north and strengthens it. One frame must
    // not snap the blades round; a couple of seconds settles onto live values.
    state.wind = Math.PI / 2; state.windStrength = 'strong';
    ctx.time += 1 / 60; cover.update(ctx);
    expect(dir.x).toBeGreaterThan(.9); // eased, not jumped to 0
    expect(dir.y).toBeGreaterThan(0); expect(dir.y).toBeLessThan(.2);
    expect(strength.value).toBeGreaterThan(1); expect(strength.value).toBeLessThan(1.2);
    for (let i = 0; i < 240; i++) { ctx.time += 1 / 60; cover.update(ctx); }
    expect(dir.x).toBeCloseTo(0, 1); expect(dir.y).toBeCloseTo(1, 1); expect(strength.value).toBeCloseTo(1.7, 1);
    // The front has turned more: direction keeps moving and then holds.
    state.wind = Math.PI; state.windStrength = 'calm';
    for (let i = 0; i < 300; i++) { ctx.time += 1 / 60; cover.update(ctx); }
    expect(dir.x).toBeCloseTo(-1, 1); expect(dir.y).toBeCloseTo(0, 1); expect(strength.value).toBeCloseTo(.35, 1);
    cover.dispose(ctx);
  }, 20000);
});
