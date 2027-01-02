/**
 * The phone tier's light, worked out at the corners of the triangles.
 *
 * A speed test on an iPhone 15 (January 2027) found the field's light was all
 * that held it back: the same triangles in one flat colour ran at a full sixty
 * frames a second, and lit ones at thirty, falling to ten once the chip had
 * been busy for half a minute. Softening the picture hardly helped, because a
 * blade of grass is about a pixel wide: most of what was shaded was the edge of
 * something. Every one of those pixels worked out the season, frost, cloud
 * shade, fog, five shadow samples and the whole colour grade for itself.
 *
 * None of that changes across a blade, and hardly across a yard of ground. So
 * here each corner works out the finished screen colour twice, in the sun and
 * out of it, and a pixel only chooses between them by its shadow. Plants take
 * even the shadow at their corners. What a material paints on its own pixels
 * (`detail`) is laid over the top as a share of its own colour.
 *
 * Nor do plants drop pixels to fade: a shader that can discard makes a phone's
 * chip draw everything hidden behind it too. They shrink away instead, and
 * those right at the eye bow out of its way.
 *
 * Materials ask for it with `lightAtCorners`, which does nothing on High. What
 * does not ask (flat facets, polished steel, the dog's coat) keeps its light on
 * every pixel, but is spared work that comes to the same answer (`spare`).
 */
import * as THREE from 'three';
import { ATMOSPHERE_GLSL, CORNER_ON, FOG_UNIFORM, UPLAND_WOODY } from './atmosphere';
import { FIELD_EXEMPT, FIELD_UNIFORM } from './fieldConditions';
import { EYE_CLEAR } from './foliageLight';
import { GRADE_TONE_GLSL, GRADE_UNIFORM } from './grade';

export const CORNER = 'UPLAND_CORNER';
const MARK = '// upland corner light';

type Chunks = Record<string, string>;
type Shader = { vertexShader: string; fragmentShader: string };
let installed = false;
/** Whether this device lights at the corners. */
export const cornersInstalled = (): boolean => installed;

export interface CornerLight {
  /** Thin growing things: shadow at the corners too, and nothing dropped. */
  plant?: boolean;
  /** Both faces take the normal as it stands, as ground-lit blades do. */
  up?: boolean;
  /** How far it is lit as the open ground is, 0 to 1. A blade folded into flat
   * strips would otherwise be bright and dark by turns. */
  level?: number;
  /** The material paints its own pixels; keep that over the corner colours. */
  detail?: boolean;
  /** What the month makes of its colour `c`, in GLSL statements: for a material
   * that turns its own leaves, and leaves that out of its pixels (`CORNER_ON`).
   * `cornerFlat` is how much of its own painting that hides, 0 to 1. */
  year?: string;
  /** Light of its own, in GLSL: `c` is the surface colour after the weather. */
  glow?: string;
}

/** Light this material at its corners on the phone tier; call it from
 * onBeforeCompile, at any point in it. */
export function lightAtCorners(shader: Shader, { plant = false, up = false, level = 0, detail = false, year, glow }: CornerLight = {}, on = installed): void {
  if (!on || shader.vertexShader.includes(`#define ${CORNER}\n`)) return;
  const defines = `#define ${CORNER}\n${plant ? `#define ${CORNER}_PLANT\n` : ''}${up ? `#define ${CORNER}_UP\n` : ''}${level ? `#define ${CORNER}_LEVEL ${level.toFixed(2)}\n` : ''}${detail ? `#define ${CORNER}_DETAIL\n` : ''}${year ? `#define ${CORNER}_YEAR ${year.replace(/\s+/g, ' ')}\n` : ''}${glow ? `#define ${CORNER}_GLOW ${glow}\n` : ''}`;
  shader.vertexShader = defines + shader.vertexShader;
  shader.fragmentShader = defines + shader.fragmentShader;
}

/** The same for a material with nothing else to say about its shader. */
export function cornerLit<T extends THREE.Material>(material: T, options: CornerLight = {}): T {
  const key = `corner-lit-${JSON.stringify(options)}`;
  material.onBeforeCompile = shader => lightAtCorners(shader, options);
  material.customProgramCacheKey = () => key;
  return material;
}

const ON = `#if defined( ${CORNER} ) && defined( USE_FOG ) && defined( FOG_EXP2 ) && ( NUM_DIR_LIGHTS > 0 ) && ! defined( FLAT_SHADED )
	#define ${CORNER_ON}
#endif`;
const VARYINGS = `
	#if defined( ${CORNER}_PLANT )
		centroid varying vec3 vCornerLit;
	#else
		centroid varying vec3 vCornerLit;
		centroid varying vec3 vCornerShade;
	#endif
	#ifdef ${CORNER}_DETAIL
		varying float vCornerBare;
	#endif`;

const PARS_VERTEX = `${MARK}
${ON}
#ifdef ${CORNER_ON}
	uniform vec3 diffuse;
	uniform vec3 emissive;
	uniform vec3 fogColor;
	uniform float fogDensity;
	uniform float toneMappingExposure;
	#ifdef UPLAND_FOLIAGE
		uniform float uLeafThrough;
	#endif
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0 && defined( ${CORNER}_PLANT )
		uniform sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
	#endif
	${VARYINGS}
	#include <lights_pars_begin>
	${ATMOSPHERE_GLSL}
	${GRADE_TONE_GLSL}
#endif`;

const f = (value: number) => value.toFixed(2);
const VERTEX = `${MARK}
#ifdef ${CORNER_ON}
{
	vec3 cornerNormal = normalize( transformedNormal ), cornerView = normalize( - mvPosition.xyz );
	#if defined( DOUBLE_SIDED ) && ! defined( ${CORNER}_UP )
		// Two-sided and lit as it faces: turn to the eye, as a pixel would.
		if ( dot( cornerNormal, cornerView ) < 0.0 ) cornerNormal = - cornerNormal;
	#endif
	#ifdef ${CORNER}_LEVEL
		cornerNormal = normalize( mix( cornerNormal, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz, ${CORNER}_LEVEL ) );
	#endif
	vec3 cornerWorld = cameraPosition + vFogRay;
	vec3 cornerUp = normalize( ( vec4( cornerNormal, 0.0 ) * viewMatrix ).xyz );
	vec3 c = diffuse;
	#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
		c *= vColor.rgb;
	#endif
	float cornerFlat = 0.0;
	#ifdef ${CORNER}_YEAR
	{ ${CORNER}_YEAR }
	#endif
	float cornerWet = 0.0, cornerHidden = 0.0;
	#ifndef ${FIELD_EXEMPT}
	{
		float surface = min( vUplandSurface, 1.0 ), plant = step( 1.5, vUplandSurface ) * step( vUplandSurface, 2.5 ), woody = step( 2.5, vUplandSurface );
		#ifdef ${CORNER}_DETAIL
			// How much of its own paint snow or frost would cover here.
			if ( ${FIELD_UNIFORM}[1].w + ${FIELD_UNIFORM}[2].y > 0.0 ) {
				vec3 pale = uplandFieldColor( c * 1.25, cornerWorld, cornerUp, surface, plant, woody, cornerWet );
				vec3 own = uplandFieldColor( c, cornerWorld, cornerUp, surface, plant, woody, cornerWet );
				cornerHidden = clamp( 1.0 - ( uplandLuma( pale ) - uplandLuma( own ) ) / max( .25 * uplandLuma( own ), 1e-4 ), 0.0, 1.0 );
				c = own;
			} else
		#endif
		c = uplandFieldColor( c, cornerWorld, cornerUp, surface, plant, woody, cornerWet );
		cornerWet *= smoothstep( .6, .95, cornerUp.y );
	}
	#endif
	vec3 cornerBounce = c * RECIPROCAL_PI;
	vec3 sunColor = directionalLights[ 0 ].color, sunWay = directionalLights[ 0 ].direction;
	// What the cast shadow can take away, and what it cannot.
	vec3 cornerSun = saturate( dot( cornerNormal, sunWay ) ) * sunColor * cornerBounce, cornerFill = vec3( 0.0 );
	#ifdef UPLAND_FOLIAGE
	{
		float into = saturate( dot( - cornerView, sunWay ) );
		vec3 through = sunColor * ( into * into * into * uLeafThrough ) * cornerBounce * vec3( 1.28, 1.06, .5 );
		cornerSun += through;
		#ifdef ${UPLAND_WOODY}
			cornerFill += .45 * through + .09 * sunColor * cornerBounce;
		#endif
	}
	#endif
	#if NUM_DIR_LIGHTS > 1
		cornerFill += saturate( dot( cornerNormal, directionalLights[ 1 ].direction ) ) * directionalLights[ 1 ].color * cornerBounce;
	#endif
	vec3 cornerSky = ambientLightColor;
	#if NUM_HEMI_LIGHTS > 0
		cornerSky += getHemisphereLightIrradiance( hemisphereLights[ 0 ], cornerNormal );
	#endif
	vec2 cornerGround = uplandGroundLight( cornerWorld );
	float cornerShine = cornerGround.y * mix( 1.0, cornerGround.x, .3 );
	vec3 cornerRest = cornerFill * cornerShine + cornerSky * cornerBounce * cornerGround.x + emissive
		+ ${FIELD_UNIFORM}[5].rgb * cornerWet * pow( 1.0 - saturate( dot( cornerNormal, cornerView ) ), 5.0 ) * .16;
	#ifdef ${CORNER}_GLOW
		cornerRest += ${CORNER}_GLOW;
	#endif
	cornerSun *= cornerShine;

	float cornerLight = 1.0;
	#ifdef ${CORNER}_PLANT
		#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
		if ( receiveShadow ) {
			vec3 at = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
			at.z += directionalLightShadows[ 0 ].shadowBias;
			if ( all( greaterThanEqual( at.xy, vec2( 0.0 ) ) ) && all( lessThanEqual( at.xy, vec2( 1.0 ) ) ) && at.z <= 1.0 )
				cornerLight = mix( 1.0, texture( directionalShadowMap[ 0 ], at ), directionalLightShadows[ 0 ].shadowIntensity );
			#ifndef UPLAND_OWN_SHADE
				cornerLight *= uplandPastDogs( mvPosition.xyz, sunWay );
			#endif
		}
		#endif
	#endif

	float fogDistance = length( vFogRay ), fogX = fogDensity * fogDistance;
	float cornerFog = min( 1.0 - exp( - fogX * fogX / ( 1.0 + fogX ) ), 1.0 - ${FOG_UNIFORM}[3].w );
	float cornerPool = uplandPooledFog( vFogRay, fogDistance );
	// three hands the fog colour over encoded for the screen.
	vec3 cornerAir = uplandFogTint( uplandToLinear( fogColor ), vFogRay / max( fogDistance, 1e-4 ) );
	cornerAir = mix( cornerAir, ${FOG_UNIFORM}[4].rgb, ${FOG_UNIFORM}[4].a * smoothstep( 600.0, 4500.0, fogDistance ) );
	#define CORNER_SEEN( light ) uplandGradeTone( mix( mix( light, ${FOG_UNIFORM}[3].rgb, cornerPool ), cornerAir, cornerFog ), toneMappingExposure )
	#ifdef ${CORNER}_PLANT
		vCornerLit = CORNER_SEEN( cornerSun * cornerLight + cornerRest );
	#else
		vCornerLit = CORNER_SEEN( cornerSun + cornerRest );
		vCornerShade = CORNER_SEEN( cornerRest );
	#endif
	#ifdef ${CORNER}_DETAIL
		vCornerBare = ( 1.0 - cornerPool ) * ( 1.0 - cornerFog ) * ( 1.0 - cornerHidden ) * ( 1.0 - cornerFlat );
	#endif

	#if defined( ${CORNER}_PLANT ) && ! defined( ${UPLAND_WOODY} )
	{
		// A hunter pushes brush aside: what stands at the eye bows under it.
		float clear = smoothstep( ${f(EYE_CLEAR.grass[0])}, ${f(EYE_CLEAR.grass[1])}, length( mvPosition.xyz ) );
		if ( clear < 1.0 ) gl_Position = projectionMatrix * vec4( mvPosition.xyz - ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz * ( 1.0 - clear ), 1.0 );
	}
	#endif
}
#endif`;

const PARS_FRAGMENT = `${MARK}
${ON}
#ifdef ${CORNER_ON}
	${VARYINGS}
#endif`;

const TAPS = [0, 1, 2, 3, 4].map(i => {
  const reach = Math.sqrt((i + .5) / 5), turn = i * 2.399963229728653;
  return [Math.cos(turn) * reach, Math.sin(turn) * reach] as const;
});
/** three's five shadow samples, each turned by its own sine and cosine, turned once for all. */
const SLOW_TAP = (i: number) => `vogelDiskSample( ${i}, 5, phi ) * radius`;
const QUICK_TAP = (i: number) => `turned * vec2( ${TAPS[i][0].toFixed(6)}, ${TAPS[i][1].toFixed(6)} )`;
const PHI = 'float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;';

const FRAGMENT = `${MARK}
#ifdef ${CORNER_ON}
	#ifdef ${CORNER}_PLANT
		vec3 cornerColor = vCornerLit;
	#else
		float cornerLight = 1.0;
		#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
		if ( receiveShadow ) {
			DirectionalLightShadow cornerShadow = directionalLightShadows[ 0 ];
			cornerLight = getShadow( directionalShadowMap[ 0 ], cornerShadow.shadowMapSize, cornerShadow.shadowIntensity, cornerShadow.shadowBias, cornerShadow.shadowRadius, vDirectionalShadowCoord[ 0 ] );
			#ifndef UPLAND_OWN_SHADE
				cornerLight *= uplandPastDogs( - vViewPosition, directionalLights[ 0 ].direction );
			#endif
		}
		#endif
		vec3 cornerColor = mix( vCornerShade, vCornerLit, cornerLight );
	#endif
	#ifdef ${CORNER}_PAINT
		// Painted beforehand, on the screen's own scale (paintedGround.ts).
		cornerColor *= mix( vec3( 1.0 ), ${CORNER}_PAINT, vCornerBare );
	#elif defined( ${CORNER}_DETAIL )
	{
		vec3 plain = diffuse;
		#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
			plain *= vColor.rgb;
		#endif
		// On screen a colour goes by a little over the square root of its light.
		cornerColor *= pow( mix( vec3( 1.0 ), clamp( diffuseColor.rgb / max( plain, vec3( 1e-4 ) ), .02, 6.0 ), vCornerBare ), vec3( .62 ) );
	}
	#endif
	gl_FragColor.rgb = cornerColor * uplandVignette();
	#define UPLAND_FOG_DONE
	#define UPLAND_ON_SCREEN
#else`;

/**
 * Patch the shared chunks for the phone tier, after every other patch and
 * before any material compiles. Returns false, changing nothing, if they no
 * longer read as expected; a test fails on that.
 */
export function installCornerLight(chunks: Chunks = THREE.ShaderChunk as unknown as Chunks): boolean {
  const { fog_pars_vertex: pv, fog_vertex: v, fog_pars_fragment: pf, tonemapping_fragment: tone, colorspace_fragment: space, shadowmap_pars_fragment: shadow } = chunks;
  if (pv?.includes(MARK)) return installed = true;
  const graded = 'gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );';
  const lights = ['normal_fragment_maps', 'lights_lambert_fragment', 'lights_fragment_begin', 'lights_fragment_maps', 'lights_fragment_end'];
  if (!v?.includes('vFogRay') || !pf?.includes('vFogRay') || !tone?.includes(graded) || !chunks.tonemapping_pars_fragment?.includes(GRADE_UNIFORM)
    || !chunks.lights_pars_begin?.includes('uplandFieldColor') || !chunks.lights_pars_begin.includes('uplandPastDogs')
    || !space?.includes('linearToOutputTexel') || !shadow?.includes(PHI) || ![0, 1, 2, 3, 4].every(i => shadow.includes(SLOW_TAP(i)))
    || !lights.every(name => chunks[name] !== undefined)) return false;
  chunks.fog_pars_vertex = `${pv}\n${PARS_VERTEX}`;
  chunks.fog_vertex = `${v}\n${VERTEX}`;
  chunks.fog_pars_fragment = `${pf}\n${PARS_FRAGMENT}`;
  for (const name of lights) chunks[name] = `#ifndef ${CORNER_ON}\n${chunks[name]}\n#endif`;
  // What keeps its pixel light: the grade already ends in screen colour, so
  // it is not taken back to light only to be encoded again.
  const direct = tone.replace(graded, `#ifdef USE_FOG\n\tgl_FragColor.rgb = uplandGradeDisplay( gl_FragColor.rgb, toneMappingExposure );\n\t#define UPLAND_ON_SCREEN\n\t#else\n\t${graded}\n\t#endif`);
  chunks.tonemapping_fragment = `${FRAGMENT}\n${direct}\n#endif`;
  chunks.colorspace_fragment = `#ifndef UPLAND_ON_SCREEN\n${space}\n#endif`;
  let quick = shadow.replace(PHI, `${PHI}\n\t\t\t\tfloat turnCos = cos( phi ) * radius, turnSin = sin( phi ) * radius;\n\t\t\t\tmat2 turned = mat2( turnCos, turnSin, - turnSin, turnCos );`);
  for (let i = 0; i < 5; i++) quick = quick.replaceAll(SLOW_TAP(i), QUICK_TAP(i));
  chunks.shadowmap_pars_fragment = quick;
  return installed = true;
}
