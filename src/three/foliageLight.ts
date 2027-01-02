import { GRAIN_GLSL, shareGrain } from './temporalGrain';
import type * as THREE from 'three';
import { CORNER_ON, UPLAND_WOODY } from './atmosphere';

/**
 * Light through leaves, for every plant material on both tiers.
 *
 * A Lambert blade lit from behind is as dark as a stone lit from behind, so
 * any view toward the sun turned the field to mud. Real grass and autumn
 * leaves glow there: the sun comes through them, warmer and more saturated
 * than off them. The term rides three's own direct light, so shadows, cloud
 * shade and sky occlusion still apply. Brush shadows itself, which would put
 * out every crown's far side; it takes a smaller unshadowed share as well.
 *
 * Plants also dissolve in the last arm's length before the eye. A hunter
 * pushes brush aside; a camera inside a crown used to fill the screen with
 * three flat triangles. Nothing further off than that is ever thinned.
 */
const FOLIAGE = 'UPLAND_FOLIAGE';

const DIRECT = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
const LEAF_GLSL = /* glsl */`
#ifdef ${FOLIAGE}
	uniform float uLeafThrough;
	vec3 uplandThrough( const in vec3 sun, const in vec3 light, const in vec3 view, const in vec3 leaf ) {
		float into = saturate( dot( -view, sun ) );
		return light * ( into * into * into * uLeafThrough ) * BRDF_Lambert( leaf * vec3( 1.28, 1.06, .5 ) );
	}
#endif`;
const THROUGH = `${DIRECT}
	#ifdef ${FOLIAGE}
		reflectedLight.directDiffuse += uplandThrough( directLight.direction, directLight.color, geometryViewDir, material.diffuseColor );
	#endif`;
const CROWN = /* glsl */`
#if defined( ${FOLIAGE} ) && defined( ${UPLAND_WOODY} ) && ( NUM_DIR_LIGHTS > 0 )
	reflectedLight.directDiffuse += .45 * uplandThrough( directionalLights[ 0 ].direction, directionalLights[ 0 ].color, geometryViewDir, material.diffuseColor );
	// Light rattles about inside a crown, so its far side never goes dead.
	reflectedLight.directDiffuse += .09 * directionalLights[ 0 ].color * BRDF_Lambert( material.diffuseColor );
#endif`;

/** Patch three's Lambert light. Runs before any material compiles; returns
 * false, changing nothing, if three's chunks no longer read as expected. */
export function installFoliageLight(chunks: Record<string, string>): boolean {
  const pars = chunks.lights_lambert_pars_fragment, begin = chunks.lights_fragment_begin;
  if (pars?.includes(FOLIAGE)) return true;
  if (!pars?.includes(DIRECT) || !pars.includes('void RE_Direct_Lambert') || !begin?.includes('IncidentLight directLight')) return false;
  chunks.lights_lambert_pars_fragment = pars.replace('void RE_Direct_Lambert', `${LEAF_GLSL}\nvoid RE_Direct_Lambert`).replace(DIRECT, THROUGH);
  chunks.lights_fragment_begin = begin + CROWN;
  return true;
}

/** Metres from the eye: gone by the first, whole by the second. */
export const EYE_CLEAR = { grass: [.3, .75], woody: [.7, 1.9] } as const;

const glsl = (value: number) => value.toFixed(2);
const DISSOLVE = /* glsl */`
// Lit at the corners, grass bows out of the eye's way instead (cornerLight.ts).
#if ! defined( ${CORNER_ON} ) || defined( ${UPLAND_WOODY} )
{
	float eyeClear = length( vViewPosition );
	#ifdef ${UPLAND_WOODY}
		eyeClear = smoothstep( ${glsl(EYE_CLEAR.woody[0])}, ${glsl(EYE_CLEAR.woody[1])}, eyeClear );
	#else
		eyeClear = smoothstep( ${glsl(EYE_CLEAR.grass[0])}, ${glsl(EYE_CLEAR.grass[1])}, eyeClear );
	#endif
	if ( eyeClear < .999 && uplandGrain( fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) ) ) >= eyeClear ) discard;
}
#endif`;

/** Make a plant's shader take light from behind; call it from
 * onBeforeCompile. `through` is a uniform, so programs stay shared. Plants
 * that never stand at the eye pass `atEye` false and keep every pixel. */
export function lightThroughLeaves(shader: { vertexShader?: string; fragmentShader: string; uniforms: Record<string, THREE.IUniform> }, through = .9, atEye = true): void {
  shader.uniforms.uLeafThrough = { value: through };
  if (atEye) shareGrain(shader);
  if (shader.fragmentShader.startsWith(`#define ${FOLIAGE}`)) return;
  if (shader.vertexShader) shader.vertexShader = `#define ${FOLIAGE}\n${shader.vertexShader}`;
  const clip = '#include <clipping_planes_fragment>';
  shader.fragmentShader = `#define ${FOLIAGE}\n${atEye ? GRAIN_GLSL + shader.fragmentShader.replace(clip, `${clip}${DISSOLVE}`) : shader.fragmentShader}`;
}
