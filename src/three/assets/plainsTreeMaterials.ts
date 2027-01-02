import * as THREE from 'three';
import { lightAtCorners } from '../cornerLight';
import { CORNER_ON, UPLAND_WOODY } from '../atmosphere';
import { lightThroughLeaves } from '../foliageLight';
import { KIT_LEAF_GLSL } from '../groundKit/kitShader';
import { BARE_CROWN_GLSL, CROWN_FACING_GLSL, CROWN_LEAFAGE_GLSL, BARE_GLSL, bareWood, LEAF_YEAR_VERTEX_GLSL } from '../bareCrown';
import { OWN_LEAF_YEAR } from '../fieldConditions';

const NOISE = /* glsl */`
float barkHash(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float barkNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(barkHash(i), barkHash(i + vec3(1,0,0)), f.x), mix(barkHash(i + vec3(0,1,0)), barkHash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(barkHash(i + vec3(0,0,1)), barkHash(i + vec3(1,0,1)), f.x), mix(barkHash(i + vec3(0,1,1)), barkHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

/** Bark for the grown plains trees: faceted wood whose faces break into
 * furrows and plates beside the eye and return to plain facets far off. */
export function plainsWoodMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });
  material.customProgramCacheKey = () => 'plains-bark-v1';
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBarkAt;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        // In metres, so a sapling and an old cottonwood share one bark.
        vec3 barkScale = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
        #ifdef USE_INSTANCING
        barkScale *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        #endif
        vBarkAt = position * barkScale;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vBarkAt;\n${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float barkNear = 1.0 - smoothstep(12.0, 34.0, length(vViewPosition));
        if (barkNear > 0.0) {
          float furrow = barkNoise(vec3(vBarkAt.x * 17.0, vBarkAt.y * 2.1, vBarkAt.z * 17.0));
          float plate = barkNoise(vec3(vBarkAt.x * 34.0, vBarkAt.y * 7.0, vBarkAt.z * 34.0) + 7.3);
          float crack = smoothstep(.36, .56, furrow * .68 + plate * .32);
          diffuseColor.rgb *= mix(1.0, mix(.52, 1.16, crack) * (.92 + plate * .16), barkNear);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.88, .98, .80), barkNear * .5 * (1.0 - smoothstep(.1, 1.1, vBarkAt.y)));
        }`);
  };
  return material;
}

const SWAY = /* glsl */`
        vec3 treeOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
        treeOrigin = instanceMatrix[3].xyz;
        #endif
        treeOrigin += modelMatrix[3].xyz;
        float treePhase = treeOrigin.x * .21 + treeOrigin.z * .17;
        float treeSway = sin(uTreeTime * .9 + treePhase) * .6 + sin(uTreeTime * 2.3 + treePhase * 1.7 + position.x * 3.0) * .4;
        float treeReach = smoothstep(.35, 1.0, position.y);
        transformed.x += treeSway * treeReach * .012;
        transformed.z += treeSway * treeReach * .008;`;

/** A spray at the lens draws in to nothing instead of filling the view. */
const CLEAR_OF_EYE = /* glsl */`vec4 sprayAt = vec4(sprayRoot, 1.0);
        #ifdef USE_INSTANCING
        sprayAt = instanceMatrix * sprayAt;
        #endif
        transformed = mix(sprayRoot + (transformed - position), transformed, smoothstep(.9, 2.6, distance((modelMatrix * sprayAt).xyz, cameraPosition)));`;

/**
 * Leaf masses: vertex-lit, with a slow sway that grows with height so trunks
 * stay planted. `userData.time` is the uniform to advance. Works for single
 * meshes and instanced crowns alike.
 *
 * Within `reach` the masses draw in and darken, and leaves take over the crown.
 * With `sprays` it draws the leaves that stand out of those masses instead
 * (plainsTree.ts leafSprays): grown out of the crown by the distance to the
 * eye, whole at the first reach and gone at the second, so there is no moment
 * at which a tree changes.
 */
export function plainsFoliageMaterial(reach: readonly [number, number], sprays = false): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x6d5a2c, emissiveIntensity: .05, side: sprays ? THREE.DoubleSide : THREE.FrontSide });
  const time = { value: 0 };
  material.userData.time = time;
  material.defines = { [UPLAND_WOODY]: '', [OWN_LEAF_YEAR]: '' };
  material.customProgramCacheKey = () => `plains-foliage-v4-${reach.join('-')}-${sprays ? 'sprays' : 'mass'}`;
  material.onBeforeCompile = shader => {
    shader.uniforms.uTreeTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTreeTime;\n${LEAF_YEAR_VERTEX_GLSL}\nvarying float vBare;\nattribute vec3 ${sprays ? 'sprayRoot;\nattribute vec3 leafRib' : 'massAt'};`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${SWAY}
        float sprayGrown = 1.0 - smoothstep(${reach[0].toFixed(1)}, ${reach[1].toFixed(1)}, distance(treeOrigin, cameraPosition));
        vBare = ${BARE_GLSL};
${sprays ? `        // A fallen leaf draws in to its rib and stands as a longer twig; a few brown ones hang on.
        vBare *= step(.05, fract(dot(sprayRoot, vec3(157.0, 113.0, 271.0))));
        vec3 sway = transformed - position, spray = mix(position, leafRib, .86 * vBare) + (leafRib - sprayRoot) * .55 * vBare;
        vec4 sprayAt = vec4(sprayRoot, 1.0);
        #ifdef USE_INSTANCING
        sprayAt = instanceMatrix * sprayAt;
        #endif
        // Grown by the tree's distance, and drawn in again at the lens.
        transformed = sway + mix(sprayRoot, spray, sprayGrown * smoothstep(.9, 2.6, distance((modelMatrix * sprayAt).xyz, cameraPosition)));
        // Leaves tremble a little on their own; twigs hardly do.
        transformed += (position - sprayRoot) * sin(uTreeTime * 5.1 + dot(sprayRoot, vec3(71.0, 53.0, 67.0))) * .10 * sprayGrown * (1.0 - .85 * vBare);` : `        vec3 drawnIn = (position - massAt) * mix(.42, .10, vBare) * sprayGrown;
        transformed -= drawnIn;
        // In metres, for the leaf pattern on what still shows of a mass.
        vKitLeaf = sprayGrown; vKitLeafAt = (position - drawnIn) * length(modelMatrix[1].xyz);
        #ifdef USE_INSTANCING
        vKitLeafAt *= length(instanceMatrix[1].xyz);
        #endif`}`);
    if (!sprays) {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vKitLeaf;\nvarying vec3 vKitLeafAt;')
        .replace('#include <fog_vertex>', 'vColor.rgb *= 1.0 - .30 * sprayGrown;\n#include <fog_vertex>');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${KIT_LEAF_GLSL}`).replace('#include <color_fragment>', `#include <color_fragment>
        if (vKitLeaf > .01) {
          vec3 facet = abs(cross(dFdx(vKitLeafAt), dFdy(vKitLeafAt)));
          vec2 plane = facet.y > facet.x && facet.y > facet.z ? vKitLeafAt.xz : facet.x > facet.z ? vKitLeafAt.zy : vKitLeafAt.xy;
          vec2 leaf = kitLeaves(plane * 4.6);
          diffuseColor.rgb *= 1.0 + ((leaf.y - .5) * .75 - smoothstep(.22, .72, leaf.x) * .50 + .12) * vKitLeaf;
        }`);
    }
    // The leaf year: green in September, turned, then down to bare grey wood.
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying float vBare;${sprays ? '' : BARE_CROWN_GLSL + CROWN_LEAFAGE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
#ifdef UPLAND_FIELD_LIT
${sprays ? '' : `        if (vBare > 0.0 && crownGap(vKitLeafAt, vViewPosition, mix(3.4, 1.0, vBare)) > 0.0) discard;
`}${sprays ? `#ifndef ${CORNER_ON}
        // The few still hanging in winter are dry brown.
        float hung = smoothstep(.3, .85, uplandField[6].w) * (1.0 - step(.01, vBare));
        diffuseColor.rgb = uplandCrown(diffuseColor.rgb, 1.0, mix(uplandField[6].zw, vec2(0.0, .34), hung)) * (1.0 - .45 * hung);
        ${bareWood('vBare')}
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(.2126, .7152, .0722))), .35 * hung);
#endif` : `#ifndef ${CORNER_ON}
        diffuseColor.rgb = uplandCrown(diffuseColor.rgb, 1.0, uplandField[6].zw);
#endif
        ${CROWN_FACING_GLSL}
        // Drawn leaves cover the masses near by; past them the masses are the tree.
        vec2 crownLeaves = crownLeafage(vKitLeafAt, crownFacing, (1.0 - vBare) * (1.0 - .75 * vKitLeaf));
        if (crownLeaves.y < 0.0) discard;
        diffuseColor.rgb *= crownLeaves.x;
#ifndef ${CORNER_ON}
        ${bareWood('vBare')}
#endif`}
#endif`);
    // Each leaf is lit as part of its mass, whichever way the card faces.
    if (sprays) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    lightThroughLeaves(shader, .42);
    lightAtCorners(shader, { plant: true, up: sprays, detail: !sprays, year: sprays ? `float hung = smoothstep(.3, .85, uplandField[6].w) * (1.0 - step(.01, vBare));
      c = uplandCrown(c, 1.0, mix(uplandField[6].zw, vec2(0.0, .34), hung)) * (1.0 - .45 * hung);
      ${bareWood('vBare', 'c')}
      c = mix(c, vec3(dot(c, vec3(.2126, .7152, .0722))), .35 * hung);` : `c = uplandCrown(c, 1.0, uplandField[6].zw); ${bareWood('vBare', 'c')}` });
  };
  return material;
}

/** Eastern red cedar: the same leaf light, no sway, both faces drawn. Within
 * `reach` the spire's broad sprays draw in and its faces darken to shade, and
 * the `fronds` (plainsTree.ts cedarFronds) grow out to cover it. */
export function redCedarMaterial(reach: readonly [number, number], fronds = false): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.defines = { [UPLAND_WOODY]: '' };
  material.customProgramCacheKey = () => `plains-red-cedar-v2-${reach.join('-')}-${fronds ? 'fronds' : 'spire'}`;
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 sprayRoot;\nvarying float vCedarNear;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 treeOrigin = modelMatrix[3].xyz;
        #ifdef USE_INSTANCING
        treeOrigin += instanceMatrix[3].xyz;
        #endif
        float frondsGrown = 1.0 - smoothstep(${reach[0].toFixed(1)}, ${reach[1].toFixed(1)}, distance(treeOrigin, cameraPosition));
        vCedarNear = frondsGrown;
        ${fronds ? `transformed = mix(sprayRoot, transformed, frondsGrown);
        ${CLEAR_OF_EYE}` : `transformed = mix(transformed, sprayRoot, frondsGrown);\n        transformed.xz *= 1.0 - .28 * frondsGrown;`}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vCedarNear;')
      .replace('#include <color_fragment>', `#include <color_fragment>${fronds ? '' : '\ndiffuseColor.rgb *= 1.0 - .22 * vCedarNear;'}`)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    lightThroughLeaves(shader, .35);
    lightAtCorners(shader, { plant: true, up: true, detail: !fronds });
  };
  return material;
}
