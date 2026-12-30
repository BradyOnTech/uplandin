import * as THREE from 'three';
import { englishSetterAppearance, isEnglishSetterCoatId } from './englishSetter';
import { germanShorthairedPointerAppearance, type GspCoatId } from './germanShorthairedPointer';
import { griffonAppearance, isGriffonCoatId } from './griffon';
import { englishCockerAppearance, isEnglishCockerCoatId } from './englishCocker';
import { englishPointerAppearance, isEnglishPointerCoatId } from './englishPointer';
import { isVizslaCoatId, vizslaAppearance } from './vizsla';
import { brittanyAppearance, isBrittanyCoatId } from './brittany';
import type { DogSculptLevel, SculptDetail } from './dogSculpt';
import type { Youth } from './dogYouth';
import { hairCardStrands } from './dogHairCards';
import { createCoatMotion, HAIR_REGIONS, type CoatMotion } from './generatedFollowThrough';

/**
 * The sculpted dogs' coat: markings, hair, leather, eyes and mouth in one
 * material (dogSculpt.ts carries what each point of skin is).
 *
 * It follows the approved form target (assets/source/gsp/form-target): warm
 * ground, deep patches, fine ticking. The hair is the sculpt's own, baked to a
 * relief and a picture of its locks; nothing is stranded here. Markings are painted in the bind pose, so
 * they ride the skin; a little noise drawn out along the lie of the coat
 * breaks their edges and varies the tone.
 */
export type CoatId = string;

const NOISE = 32;
let noise: THREE.Data3DTexture | null = null;
/** Two channels of tiling noise, shared by every dog for the life of the page. */
function coatNoise(): THREE.Data3DTexture {
  if (noise) return noise;
  const data = new Uint8Array(NOISE ** 3 * 2); let s = 0x2f6e2b1;
  for (let i = 0; i < data.length; i++) { s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d); s = Math.imul(s ^ s >>> 12, 0x297a2d39) + 0x9e3779b9 | 0; data[i] = (s ^ s >>> 15) & 255; }
  noise = new THREE.Data3DTexture(data, NOISE, NOISE, NOISE);
  noise.format = THREE.RGFormat; noise.type = THREE.UnsignedByteType;
  noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
  noise.minFilter = THREE.LinearMipmapLinearFilter; noise.magFilter = THREE.LinearFilter; noise.generateMipmaps = true; noise.needsUpdate = true;
  return noise;
}

type Pattern = 'GSP' | 'SETTER' | 'GRIFFON' | 'COCKER' | 'POINTER' | 'VIZSLA' | 'BRITTANY';
/** Dogs with no hair long enough to swing. */
const SMOOTH: readonly Pattern[] = ['GSP', 'POINTER', 'VIZSLA'];
interface Paint { pattern: Pattern; ground: number; primary: number; deep: number; accent: number; nose: number; eye: number; roan: number; solid: number; blaze: number; tan: number; gloss: number }

function paintFor(coatId: CoatId): Paint {
  if (isEnglishSetterCoatId(coatId)) {
    const a = englishSetterAppearance(coatId);
    return { pattern: 'SETTER', ground: a.ground, primary: a.primary, deep: a.primaryDeep, accent: a.tanPoint ?? a.primary, nose: a.nose, eye: a.eye, roan: 0, solid: 0, blaze: 1, tan: a.tanPoint === undefined ? 0 : 1, gloss: .16 };
  }
  if (isEnglishCockerCoatId(coatId)) {
    const a = englishCockerAppearance(coatId);
    return { pattern: 'COCKER', ground: a.ground, primary: a.primary, deep: a.primaryDeep, accent: a.legShade, nose: a.nose, eye: a.eye, roan: a.pattern === 'roan' ? 1 : 0, solid: a.pattern === 'solid' ? 1 : 0, blaze: a.pattern === 'roan' ? 1 : 0, tan: 0, gloss: .20 };
  }
  if (isGriffonCoatId(coatId)) {
    const a = griffonAppearance(coatId);
    return { pattern: 'GRIFFON', ground: a.ground, primary: a.primary, deep: a.primaryDeep, accent: a.grizzle, nose: a.nose, eye: a.eye, roan: 0, solid: 0, blaze: 0, tan: 0, gloss: .07 };
  }
  if (isEnglishPointerCoatId(coatId)) {
    const a = englishPointerAppearance(coatId);
    return { pattern: 'POINTER', ground: a.ground, primary: a.primary, deep: a.primaryDeep, accent: a.groundDim, nose: a.nose, eye: a.eye, roan: 0, solid: 0, blaze: a.whiteHead ? 0 : 1, tan: 0, gloss: .24 };
  }
  if (isVizslaCoatId(coatId)) {
    const a = vizslaAppearance(coatId);
    return { pattern: 'VIZSLA', ground: a.ground, primary: a.primary, deep: a.primaryDeep, accent: a.ground, nose: a.nose, eye: a.eye, roan: 0, solid: 1, blaze: 0, tan: 0, gloss: .34 };
  }
  if (isBrittanyCoatId(coatId)) {
    const a = brittanyAppearance(coatId);
    return { pattern: 'BRITTANY', ground: a.ground, primary: a.primary, deep: a.primaryDeep, accent: a.legShade, nose: a.nose, eye: a.eye, roan: a.pattern === 'roan' ? 1 : 0, solid: 0, blaze: 1, tan: 0, gloss: .18 };
  }
  const a = germanShorthairedPointerAppearance(coatId as GspCoatId);
  return { pattern: 'GSP', ground: a.ground, primary: a.primary, deep: a.primaryDeep, accent: a.groundDim, nose: a.nose, eye: a.eye,
    roan: a.pattern === 'roan' ? 1 : 0, solid: a.pattern === 'solid' ? 1 : 0, blaze: a.headBlaze ? 1 : 0, tan: 0, gloss: .30 };
}

const VERTEX_PARS = /* glsl */`
attribute vec3 coatLie;
// The coat is laid out on the tall bones; a low dog's skin is read back up to them.
#ifdef COAT_COCKER
#define COAT_AT( q ) vec3( q.x, q.y + 0.065 * clamp( ( q.y - 0.07 ) / 0.285, 0.0, 1.0 ), q.z )
#else
#define COAT_AT( q ) q
#endif
// A pup is painted by its breed's grown shape, so its markings lie where they will always lie.
#ifdef COAT_YOUNG
attribute vec3 coatBind;
#else
#define coatBind position
#endif
attribute vec4 coatSurface;
attribute vec4 coatShade;
attribute vec4 coatTangent;
attribute vec2 coatUv;
uniform float coatBreath;
#ifndef COAT_SMOOTH
uniform vec3 coatSwing[ ${HAIR_REGIONS.length} ];
#endif
/** Gaze (yaw, pitch) and lids; each leg's muscle and how far ahead its paw is. */
uniform vec3 coatFace;
uniform vec2 coatLimb[ 4 ];
float coatBulge = 0.0;
/** One muscle: a soft swelling of the skin at rest, and how it tips the light. */
void coatMuscle( vec3 p, vec3 centre, vec3 reach, float high, inout vec3 slope ) {
	vec3 q = ( p - centre ) / reach; float h = high * exp( - dot( q, q ) );
	coatBulge += h; slope -= 2.0 * h * q / reach;
}
varying vec4 vCoatTangent;
varying vec2 vCoatUv;
varying vec3 vCoatBind;
varying vec3 vCoatLie;
varying vec3 vCoatLieView;
varying vec4 vCoatSurface;
varying vec4 vCoatShade;`;

/**
 * Shoulder and thigh at work, in the bind pose, before the bones move it. The
 * long head of the triceps and the two thigh muscles bunch under load with a
 * hollow drawn between them; the blade slides back over the ribs as its leg
 * reaches out, and forward as it drives.
 */
const MUSCLE = /* glsl */`
{
	vec3 p = COAT_AT( coatBind );
	if ( coatSurface.y < 0.5 && p.y > 0.20 && p.z < 0.30 ) {
		float side = p.x < 0.0 ? -1.0 : 1.0; p.x *= side; vec3 slope = vec3( 0.0 );
		if ( p.z > -0.02 ) {
			vec2 limb = coatLimb[ side < 0.0 ? 0 : 1 ]; float blade = 0.140 - 0.030 * limb.y;
			coatMuscle( p, vec3( 0.096, 0.435, 0.135 ), vec3( 0.050, 0.070, 0.036 ), 0.0085 * limb.x, slope );
			coatMuscle( p, vec3( 0.090, 0.505, 0.212 ), vec3( 0.050, 0.055, 0.030 ), 0.0060 * limb.x * ( 0.6 + 0.4 * max( limb.y, 0.0 ) ), slope );
			coatMuscle( p, vec3( 0.082, 0.585, blade ), vec3( 0.050, 0.060, 0.020 ), 0.0055, slope );
			coatMuscle( p, vec3( 0.082, 0.585, blade - 0.040 ), vec3( 0.050, 0.055, 0.017 ), -0.0045, slope );
		} else {
			vec2 limb = coatLimb[ side < 0.0 ? 2 : 3 ];
			coatMuscle( p, vec3( 0.092, 0.445, COAT_HIP + 0.058 ), vec3( 0.055, 0.080, 0.032 ), 0.0085 * limb.x, slope );
			coatMuscle( p, vec3( 0.086, 0.415, COAT_HIP - 0.030 ), vec3( 0.050, 0.085, 0.030 ), 0.0080 * limb.x * ( 1.0 - 0.35 * limb.y ), slope );
			coatMuscle( p, vec3( 0.090, 0.420, COAT_HIP + 0.014 ), vec3( 0.050, 0.075, 0.013 ), -0.0060 * limb.x, slope );
			coatMuscle( p, vec3( 0.060, 0.575, COAT_HIP + 0.020 ), vec3( 0.050, 0.036, 0.045 ), 0.0055 * limb.x, slope );
		}
		coatBulge *= COAT_LEAN; slope *= COAT_LEAN; slope.x *= side;
		objectNormal = normalize( objectNormal - ( slope - objectNormal * dot( slope, objectNormal ) ) );
	}
}`;

const FRAGMENT_PARS = /* glsl */`
varying vec3 vCoatBind;
varying vec3 vCoatLie;
varying vec3 vCoatLieView;
varying vec4 vCoatSurface;
varying vec4 vCoatShade;
varying vec4 vCoatTangent;
varying vec2 vCoatUv;
uniform sampler2D coatRelief;
uniform sampler2D coatLocks;
uniform sampler2D coatStrands;
uniform sampler3D coatNoise;
uniform vec3 coatGround;
uniform vec3 coatPrimary;
uniform vec3 coatDeep;
uniform vec3 coatAccent;
uniform vec3 coatNose;
uniform vec3 coatIris;
uniform vec4 coatKind; // roan, solid, blaze, tan
uniform float coatGloss;
uniform vec3 coatFace;
/** How wet the coat is, and up to what height (bind pose). */
uniform vec2 coatWater;
/** What the light meets at this pixel, for the sunlight below. */
vec3 coatStrandView = vec3( 0.0, 0.0, 1.0 );
float coatSheen = 0.0;
float coatWet = 0.0;
float coatWrap = 0.0;
/** Crevice, paleness and height of the lock at this pixel. */
vec3 coatLock = vec3( 1.0, 0.5, 1.0 );

/** Noise drawn out along the hair: one strand is about a millimetre wide. */
vec2 coatHair( vec3 p, vec3 along, float scale ) {
	vec3 q = p * scale, s = along * 0.052;
	return ( texture( coatNoise, q ).rg * 0.30 + ( texture( coatNoise, q + s ).rg + texture( coatNoise, q - s ).rg ) * 0.22 + ( texture( coatNoise, q + s * 2.1 ).rg + texture( coatNoise, q - s * 2.1 ).rg ) * 0.13 );
}
float coatPatch( vec3 p, vec3 centre, vec3 radius, float ragged ) {
	return 1.0 - smoothstep( 0.965, 1.035, length( ( p - centre ) / radius ) + ragged );
}
float coatHash( vec3 p ) {
	p = fract( p * 0.1031 ); p += dot( p, p.yzx + 33.33 );
	return fract( ( p.x + p.y ) * p.z );
}
/** Small spots of colour through the white, longer than they are wide. */
float coatTicks( vec3 p, float scale, float share, vec2 size, float ragged ) {
	vec3 cell = floor( p * scale );
	float pick = coatHash( cell );
	if ( pick > share ) return 0.0;
	vec3 at = vec3( coatHash( cell + 3.1 ), coatHash( cell + 7.7 ), coatHash( cell + 11.3 ) ) * 0.5 + 0.25;
	float r = mix( size.x, size.y, coatHash( cell + 5.3 ) );
	vec3 off = fract( p * scale ) - at;
	off -= vCoatLie * dot( off, vCoatLie ) * 0.52;
	return 1.0 - smoothstep( r * 0.55, r, length( off ) + ragged * 0.15 );
}

vec3 coatPaint( vec3 p, float hair, float broad, float far ) {
	// Head space: how far forward and up on the face this is.
	vec3 h = ( p - vec3( 0.0, 0.70975, 0.33125 ) ) / 1.15;
	float ear = vCoatShade.w, ax = abs( h.x ), ragged = ( hair - 0.5 ) * 0.10 + ( broad - 0.5 ) * 0.16;
	float onHead = max( ear, smoothstep( -0.010, -0.002, dot( p - vec3( 0.0, 0.6825, 0.3065 ), vec3( 0.0, 0.59, 0.81 ) ) + ragged * 0.05 ) );
	float legs = 1.0 - smoothstep( 0.16, 0.36, p.y );
	#ifdef COAT_GSP
		// Laid out after the approved form target: a saddle behind the shoulder,
		// one over the loin and one on the hip, on ivory with bold ticking.
		vec3 warm = mix( coatDeep, coatPrimary, 0.95 + 0.40 * broad ); warm = mix( vec3( dot( warm, vec3( 0.30, 0.59, 0.11 ) ) ), warm, 0.74 );
		float right = smoothstep( -0.035, 0.035, p.x );
		float marks = max( coatPatch( p.zyy, vec3( mix( 0.035, 0.062, right ), vec2( mix( 0.585, 0.590, right ) ) ), vec3( mix( 0.105, 0.088, right ), vec2( mix( 0.142, 0.158, right ) ) ), ragged ),
			coatPatch( p.zyy, vec3( mix( -0.175, -0.120, right ), vec2( mix( 0.655, 0.612, right ) ) ), vec3( mix( 0.055, 0.072, right ), vec2( mix( 0.075, 0.105, right ) ) ), ragged ) );
		marks = max( marks, coatPatch( p.zyy, vec3( -0.318, vec2( mix( 0.565, 0.548, right ) ) ), vec3( mix( 0.062, 0.050, right ), vec2( mix( 0.080, 0.112, right ) ) ), ragged ) );
		// The tail is liver to a white tip.
		marks = max( marks, smoothstep( -0.320, -0.340, p.z ) * step( 0.545, p.y ) ) * smoothstep( -0.510, -0.492, p.z + ragged * 0.12 );
		float ticks = max( coatTicks( p, 41.0, mix( 0.84, 0.94, coatKind.x ), vec2( 0.12, 0.28 ), hair - 0.5 ), coatTicks( p + 4.7, 66.0, mix( 0.70, 0.92, coatKind.x ) + legs * 0.15, vec2( 0.12, 0.29 ), hair - 0.5 ) );
		ticks = mix( ticks, mix( 0.10, 0.42, coatKind.x ), far );
		vec3 ground = mix( coatGround * ( 0.92 + 0.12 * broad ), warm, coatKind.x * ( 0.16 + 0.22 * broad ) );
		vec3 body = mix( ground, warm, max( coatKind.y, max( marks, ticks * 0.90 ) ) );
		// A narrow blaze that widens over the lips, where the ticking returns.
		float chin = step( h.y, -0.0375 ) * step( ax, 0.0192 ) * step( h.z, 0.1425 );
		float blaze = coatKind.z * ( 1.0 - ear ) * ( 1.0 - chin ) * smoothstep( 0.030, 0.050, h.z ) * ( 1.0 - smoothstep( -0.0015, 0.0015, ax + ragged * COAT_FRAY - 0.0020 - 0.009 * smoothstep( 0.085, 0.130, h.z ) - 0.05 * smoothstep( 0.112, 0.158, h.z - h.y * 0.16 + ( broad - 0.5 ) * 0.036 + ( hair - 0.5 ) * 0.014 ) ) );
		// It breaks up into flecks where it meets the liver.
		blaze *= 1.0 - max( coatTicks( p + 1.9, 118.0, 0.95 - 0.55 * smoothstep( 0.135, 0.160, h.z ), vec2( 0.16, 0.42 ), hair - 0.5 ), coatTicks( p + 6.1, 150.0, 0.55, vec2( 0.16, 0.36 ), hair - 0.5 ) ) * smoothstep( 0.090, 0.110, h.z ) * ( 1.0 - far );
		float neckLiver = smoothstep( -0.050, -0.040, dot( p - vec3( 0.0, 0.6825, 0.3065 ), vec3( 0.0, 0.59, 0.81 ) ) - ax * 0.10 + ragged * 0.10 ) * step( 0.56, p.y );
		return mix( body, mix( warm, body, blaze ), max( ear, neckLiver ) );
	#endif
	#ifdef COAT_POINTER
		// A field-bred dog: clean white, coloured only on the ears and round the eyes.
		vec3 warm = mix( coatDeep, coatPrimary, 0.93 + 0.34 * broad ); warm = mix( vec3( dot( warm, vec3( 0.30, 0.59, 0.11 ) ) ), warm, 0.86 );
		vec3 ground = coatGround * ( 0.94 + 0.09 * broad );
		// The skin shows faintly pink where the hair is thin: under the belly, inside the thighs and down the legs.
		ground = mix( ground, ground * vec3( 1.0, 0.86, 0.80 ), 0.30 * ( 1.0 - smoothstep( 0.34, 0.47, p.y ) ) * ( 0.4 + 0.6 * broad ) );
		float share = 0.035 + 0.11 * legs;
		float ticks = max( coatTicks( p, 44.0, share, vec2( 0.09, 0.20 ), hair - 0.5 ), coatTicks( p + 4.7, 72.0, share, vec2( 0.10, 0.22 ), hair - 0.5 ) ) * ( 1.0 - far );
		vec3 body = mix( ground, warm, ticks * 0.55 );
		// The patch runs from the ear over the eye and cheek; the forehead and muzzle are white, freckled over the lips.
		float open_ = smoothstep( 0.070, 0.092, h.z - h.y * 0.34 + ( broad - 0.5 ) * 0.024 + ( hair - 0.5 ) * 0.010 );
		float white_ = 1.0 - smoothstep( -0.0018, 0.0018, ax + ragged * 0.030 - 0.0105 - 0.0050 * smoothstep( 0.0, 0.055, h.z ) - 0.050 * open_ );
		white_ = max( white_, 1.0 - smoothstep( -0.040, -0.026, h.y + ragged * 0.06 ) );
		white_ = max( white_, 1.0 - coatKind.z );
		float freckle = max( coatTicks( p + 1.9, 112.0, 0.30, vec2( 0.12, 0.28 ), hair - 0.5 ), coatTicks( p + 6.1, 160.0, 0.28, vec2( 0.12, 0.30 ), hair - 0.5 ) ) * smoothstep( 0.080, 0.110, h.z ) * ( 1.0 - far );
		vec3 muzzle = mix( ground, warm, freckle * 0.55 );
		// Bare pink skin shows round the nose and along the lips.
		float flesh = max( smoothstep( 0.128, 0.156, h.z + ( broad - 0.5 ) * 0.016 ), smoothstep( -0.058, -0.074, h.y ) * smoothstep( 0.05, 0.09, h.z ) * 0.7 );
		muzzle = mix( muzzle, mix( muzzle, coatNose, 0.42 ), flesh );
		// The patch is paler than the ears.
		vec3 patchTone = mix( warm, coatPrimary * 1.22 + 0.012, 0.55 );
		vec3 face = mix( patchTone, muzzle, white_ );
		float hood = smoothstep( -0.022, -0.012, dot( p - vec3( 0.0, 0.6825, 0.3065 ), vec3( 0.0, 0.59, 0.81 ) ) - ax * 0.16 + ragged * 0.10 ) * step( 0.56, p.y );
		vec3 leather = warm * mix( 1.0, 0.84, smoothstep( 0.02, -0.08, h.y ) );
		// An all-white dog has its colour in freckles, thick over the ears.
		float blot = texture( coatNoise, p * 1.9 + 0.37 ).r + ( texture( coatNoise, p * 4.1 + 0.11 ).g - 0.5 ) * 0.55 + ( hair - 0.5 ) * 0.10;
		float spots = mix( max( smoothstep( 0.60, 0.65, blot ), coatTicks( p + 3.3, 96.0, 0.34, vec2( 0.10, 0.22 ), hair - 0.5 ) * 0.8 ), 0.30, far );
		leather = mix( mix( ground * vec3( 0.97, 0.91, 0.87 ), warm, spots * 0.88 ), leather, coatKind.z );
		return mix( mix( body, face, hood ), leather, ear );
	#endif
	#ifdef COAT_VIZSLA
		// One golden rust: deeper along the back and on the ears, paler down the throat, the brisket and the breeches.
		vec3 warm = mix( coatDeep, coatPrimary, 0.94 + 0.30 * broad ); warm = mix( vec3( dot( warm, vec3( 0.30, 0.59, 0.11 ) ) ), warm, 0.93 );
		float under = 1.0 - smoothstep( 0.36, 0.56, p.y ), back = smoothstep( 0.585, 0.650, p.y ) * ( 1.0 - onHead );
		vec3 body = mix( warm, coatAccent * ( 0.94 + 0.14 * broad ), 0.20 + 0.45 * under * ( 1.0 - 0.6 * legs ) + 0.10 * hair ) * mix( 1.0, 0.86, back );
		vec3 face = mix( warm, coatAccent, 0.16 + 0.30 * smoothstep( 0.060, 0.120, h.z ) ) * mix( 1.0, 0.92, smoothstep( 0.045, 0.062, h.y ) );
		body = mix( vec3( dot( body, vec3( 0.30, 0.59, 0.11 ) ) ), body, 0.95 ); face = mix( vec3( dot( face, vec3( 0.30, 0.59, 0.11 ) ) ), face, 0.95 );
		return mix( mix( body, face, onHead * step( 0.58, p.y ) ), mix( face, warm * mix( 0.98, 0.82, smoothstep( 0.02, -0.10, h.y ) ), smoothstep( 0.050, 0.010, h.y ) ), ear );
	#endif
	#ifdef COAT_BRITTANY
		vec3 warm = mix( coatDeep, coatPrimary, 0.86 + 0.36 * broad ); warm = mix( vec3( dot( warm, vec3( 0.30, 0.59, 0.11 ) ) ), warm, 0.86 );
		vec3 white_ = coatGround * ( 0.92 + 0.12 * broad );
		// Roan: coloured and white hairs through each other, thinning down the legs and in the feathering.
		vec2 fine = coatHair( p, normalize( vCoatLie ), 33.0 );
		float drift = 0.5 + 0.5 * sin( p.z * 19.0 + sin( p.y * 15.0 ) * 2.0 ) * sin( p.y * 25.0 - p.x * 17.0 ), much = 0.34 + 0.24 * drift - 0.16 * vCoatSurface.w;
		float strand = smoothstep( 0.12, 0.88, 0.5 + ( fine.x - 0.5 ) * 2.4 + ( hair - 0.5 ) * 0.45 + much - 0.5 ), roan = coatKind.x * mix( mix( much * 0.84, strand * 0.80, 0.72 ), much * 0.84, far );
		// Freckles run down the legs of every one.
		float share = mix( 0.05 + 0.46 * legs, 0.62, coatKind.x ) * ( 1.0 - 0.7 * vCoatSurface.w );
		float ticks = max( coatTicks( p, 58.0, share, vec2( 0.10, 0.26 ), hair - 0.5 ), coatTicks( p + 2.9, 96.0, share * 0.9, vec2( 0.12, 0.28 ), hair - 0.5 ) );
		ticks = mix( ticks, share * 0.16, far );
		vec3 ground = mix( white_, warm, max( roan, ticks * 0.78 ) );
		// A broad saddle from the withers down the ribs, and another over the croup and the hip.
		float right = smoothstep( -0.030, 0.030, p.x ), edge = ragged * 2.0 + 0.13 * sin( p.z * 41.0 + p.y * 23.0 + right * 1.7 ) + 0.10 * sin( p.y * 57.0 - p.z * 33.0 );
		float marks = coatPatch( p.zyy, vec3( mix( -0.030, 0.030, right ), vec2( mix( 0.630, 0.605, right ) ) ), vec3( mix( 0.150, 0.125, right ), vec2( mix( 0.150, 0.190, right ) ) ), edge );
		marks = max( marks, coatPatch( p.zyy, vec3( mix( -0.300, -0.270, right ), vec2( mix( 0.580, 0.610, right ) ) ), vec3( mix( 0.085, 0.070, right ), vec2( mix( 0.115, 0.075, right ) ) ), edge ) );
		marks = max( marks, smoothstep( -0.325, -0.340, p.z + ragged * 0.05 ) * step( 0.540, p.y ) );
		vec3 body = mix( ground, warm, marks );
		// Colour over the ears, the eyes and the cheeks; a white blaze that opens to a white, freckled muzzle.
		float open_ = smoothstep( 0.070, 0.108, h.z - h.y * 0.10 + ( broad - 0.5 ) * 0.030 + ( hair - 0.5 ) * 0.012 );
		float blaze = ( 1.0 - ear ) * smoothstep( -0.040, -0.020, h.z ) * ( 1.0 - smoothstep( -0.0020, 0.0020, ax + ragged * 0.04 - 0.0050 - 0.0050 * smoothstep( 0.0, 0.070, h.z ) - 0.050 * open_ ) );
		blaze = max( blaze, ( 1.0 - ear ) * ( 1.0 - smoothstep( -0.050, -0.034, h.y + ragged * 0.06 ) ) );
		float freckle = max( coatTicks( p + 1.9, 100.0, 0.44, vec2( 0.14, 0.34 ), hair - 0.5 ), coatTicks( p + 6.1, 146.0, 0.34, vec2( 0.14, 0.32 ), hair - 0.5 ) ) * smoothstep( 0.066, 0.096, h.z ) * ( 1.0 - far );
		vec3 face = mix( warm, mix( white_, warm, max( freckle * 0.75, roan * 0.8 ) ), blaze );
		float hood = smoothstep( -0.030, -0.018, dot( p - vec3( 0.0, 0.6825, 0.3065 ), vec3( 0.0, 0.59, 0.81 ) ) - ax * 0.10 + ragged * 0.12 ) * step( 0.56, p.y );
		return mix( mix( body, face, hood ), warm * mix( 1.05, 0.88, smoothstep( 0.02, -0.08, h.y ) ), ear );
	#endif
	#ifdef COAT_SETTER
		vec3 warm = mix( coatDeep, coatPrimary, 0.82 + 0.34 * broad ); warm = mix( vec3( dot( warm, vec3( 0.30, 0.59, 0.11 ) ) ), warm, 0.72 );
		warm *= mix( vec3( 1.0 ), vec3( 0.90, 1.16, 1.05 ), saturate( ( warm.r - warm.b ) / max( warm.r, 0.001 ) ) );
		vec3 ground = coatGround * ( 0.92 + 0.12 * broad );
		// Belton: flecks gather in drifts, thicker down the legs and over the face.
		float drift = 0.5 + 0.5 * sin( p.z * 23.0 + sin( p.y * 17.0 ) * 2.0 ) * sin( p.y * 29.0 - p.x * 21.0 );
		float share = ( 0.34 + drift * 0.44 + legs * 0.20 ) * ( 1.0 - 0.55 * vCoatSurface.w );
		float ticks = max( coatTicks( p, 62.0, share, vec2( 0.10, 0.25 ), hair - 0.5 ), coatTicks( p + 2.9, 104.0, share * 0.9, vec2( 0.12, 0.28 ), hair - 0.5 ) );
		ticks = mix( ticks, share * 0.17, far );
		vec3 body = mix( ground, warm, ticks * 0.78 );
		body = mix( body, coatAccent, coatKind.w * ( 1.0 - smoothstep( 0.05, 0.20, p.y + ragged * 0.05 ) ) * 0.75 );
		// Colour over the eyes, the sides of the skull and the ears; a white blaze and a flecked white muzzle.
		float eyes = 1.0 - smoothstep( 0.92, 1.04, length( vec3( ax - 0.040, h.y - 0.020, h.z - 0.050 ) / vec3( 0.034, 0.030, 0.044 ) ) + ragged );
		float sides = ( 1.0 - smoothstep( 0.040, 0.050, h.z + ragged * 0.06 ) ) * smoothstep( -0.034, -0.022, h.y + ragged * 0.06 ) * smoothstep( -0.060, -0.046, h.z + ragged * 0.05 );
		float blaze = 1.0 - smoothstep( -0.0015, 0.0015, ax + ragged * 0.03 - 0.0050 - max( 0.0, h.z ) * 0.10 );
		float hood = max( eyes, sides ) * ( 1.0 - blaze * step( 0.01, h.y ) );
		vec3 face = mix( body, warm, hood );
		float cheek = coatKind.w * smoothstep( 0.014, 0.022, ax ) * ( 1.0 - smoothstep( 0.80, 1.12, length( vec2( h.y + 0.040 - ( h.z - 0.055 ) * 0.12, h.z - 0.058 ) / vec2( 0.019, 0.043 ) ) + ragged * 2.4 ) );
		cheek = max( cheek, coatKind.w * ( 1.0 - smoothstep( 0.7, 1.1, length( vec3( ax - 0.0225, h.y - 0.037, h.z - 0.062 ) / vec3( 0.008, 0.006, 0.009 ) ) ) ) );
		face = mix( face, coatAccent, cheek );
		return mix( body, mix( face, warm * mix( 1.04, 0.84, smoothstep( 0.02, -0.09, h.y ) ), ear ), max( ear, onHead * step( 0.58, p.y ) ) );
	#endif
	#ifdef COAT_COCKER
		vec3 warm = mix( coatDeep, coatPrimary, 0.80 + 0.36 * broad ); warm = mix( vec3( dot( warm, vec3( 0.30, 0.59, 0.11 ) ) ), warm, 0.80 );
		// One colour is never quite one colour: paler where the hair is long, darker along the back.
		vec3 whole = warm * mix( 0.90, 1.16, vCoatSurface.w ) * mix( 1.06, 0.92, smoothstep( 0.52, 0.64, p.y ) );
		// Roan: coloured and white hairs all through each other, gathering darker over the back and thinning down the chest and legs.
		float drift = 0.5 + 0.5 * sin( p.z * 19.0 + sin( p.y * 15.0 ) * 2.0 ) * sin( p.y * 25.0 - p.x * 17.0 );
		float share = 0.50 + 0.22 * drift + 0.16 * smoothstep( 0.40, 0.60, p.y ) - 0.10 * legs - 0.16 * vCoatSurface.w;
		vec2 fine = coatHair( p, normalize( vCoatLie ), 33.0 );
		float strand = smoothstep( 0.12, 0.88, 0.5 + ( fine.x - 0.5 ) * 2.4 + ( hair - 0.5 ) * 0.45 + share - 0.5 );
		float ticks = coatTicks( p, 132.0, 0.55, vec2( 0.14, 0.32 ), fine.y - 0.5 );
		float mixed = mix( max( mix( share * 0.84, strand * 0.86, 0.72 ), ticks * 0.74 ), share * 0.84, far );
		vec3 roan = mix( coatGround * ( 0.90 + 0.14 * broad ), warm, mixed );
		// Whole patches: a broken saddle, one hip and the root of the tail, not alike on the two sides.
		float right = smoothstep( -0.030, 0.030, p.x );
		float marks = coatPatch( p.zyy, vec3( mix( -0.075, 0.060, right ), vec2( mix( 0.660, 0.650, right ) ) ), vec3( mix( 0.135, 0.085, right ), vec2( mix( 0.135, 0.120, right ) ) ), ragged * 2.6 );
		marks = max( marks, coatPatch( p.zyy, vec3( mix( -0.345, -0.250, right ), vec2( 0.600 ) ), vec3( mix( 0.085, 0.105, right ), vec2( mix( 0.100, 0.115, right ) ) ), ragged * 2.6 ) );
		marks = max( marks, smoothstep( -0.360, -0.376, p.z ) * step( 0.500, p.y ) * smoothstep( 0.0, 0.4, right + 0.3 ) );
		vec3 body = mix( mix( roan, warm, marks ), whole, coatKind.y );
		// The head: solid ears and sides, a roan blaze that opens over the muzzle.
		float blaze = coatKind.x * ( 1.0 - ear ) * smoothstep( -0.030, 0.020, h.z ) * ( 1.0 - smoothstep( -0.0020, 0.0020, ax + ragged * 0.04 - 0.0060 - 0.050 * smoothstep( 0.060, 0.120, h.z - h.y * 0.10 ) ) );
		vec3 face = mix( warm, roan, blaze );
		face = mix( face, whole, coatKind.y );
		float neckDark = smoothstep( -0.055, -0.035, dot( p - vec3( 0.0, 0.6825, 0.3065 ), vec3( 0.0, 0.59, 0.81 ) ) - ax * 0.10 + ragged * 0.12 ) * step( 0.56, p.y );
		return mix( mix( body, face, neckDark ), mix( warm, whole, coatKind.y ) * mix( 1.06, 0.86, smoothstep( 0.02, -0.10, h.y ) ), ear );
	#endif
	#ifdef COAT_GRIFFON
		// Steel gray grizzled lock by lock, with brown over the head, a saddle and the hip.
		vec3 warm = mix( coatDeep, coatPrimary, 0.62 + 0.40 * broad ); warm = mix( vec3( dot( warm, vec3( 0.30, 0.59, 0.11 ) ) ), warm, 0.86 );
		float pale = coatLock.g;
		vec3 grizzle = mix( coatGround * 0.98, coatAccent * 1.12, smoothstep( 0.20, 0.85, pale ) * 0.52 );
		// Brown hairs run all through the gray, more of them down the legs.
		grizzle = mix( grizzle, coatPrimary * 0.95, smoothstep( 0.46 + 0.12 * ( broad - 0.5 ), 0.16, pale ) * ( 0.46 + 0.26 * legs ) );
		float edge = ragged * 1.3 + ( pale - 0.5 ) * 0.10;
		float marks = max( coatPatch( p, vec3( 0.0, 0.640, 0.020 ), vec3( 0.150, 0.130, 0.090 ), edge ), coatPatch( p, vec3( 0.0, 0.655, -0.190 ), vec3( 0.105, 0.090, 0.070 ), edge ) );
		marks = max( marks, coatPatch( p, vec3( 0.0, 0.59, -0.345 ), vec3( 0.110, 0.080, 0.075 ), edge ) );
		// The moustache, beard and brows are gray through brown.
		float brow = smoothstep( 0.022, 0.028, h.y ) * ( 1.0 - smoothstep( 0.038, 0.046, h.y + ragged * 0.04 ) ) * smoothstep( 0.030, 0.045, h.z ) * smoothstep( 0.008, 0.016, ax ), lower = smoothstep( 0.022, -0.046, h.y - 0.014 * smoothstep( 0.09, 0.16, h.z ) + 0.012 * smoothstep( 0.03, 0.10, h.z ) );
		// A grizzled blaze runs down the forehead and opens over the muzzle.
		float blaze = smoothstep( 0.004, 0.030, h.z ) * ( 1.0 - smoothstep( -0.004, 0.006, ax + ragged * 0.05 - 0.0050 - 0.016 * smoothstep( 0.075, 0.125, h.z ) ) );
		float beard = max( vCoatSurface.w * max( lower, brow * 0.34 ), blaze * 0.40 );
		beard = smoothstep( 0.14, 0.74, beard + ( pale - 0.5 ) * 0.95 * smoothstep( 0.0, 0.25, beard ) );
		vec3 whiskers = mix( mix( coatPrimary, coatAccent, 0.42 ), coatAccent * 1.22, smoothstep( 0.18, 0.80, pale ) );
		// The ends of the beard are stained warmer than its roots.
		whiskers = mix( whiskers, whiskers * vec3( 1.02, 0.86, 0.68 ), smoothstep( -0.045, -0.095, h.y + ragged * 0.10 ) * 0.75 );
		vec3 face = mix( warm, whiskers, beard * ( 1.0 - ear ) );
		float neckBrown = smoothstep( -0.070, -0.050, dot( p - vec3( 0.0, 0.6825, 0.3065 ), vec3( 0.0, 0.59, 0.81 ) ) + ragged * 0.10 ) * step( 0.56, p.y );
		return mix( mix( grizzle, warm, marks ), face, max( ear, neckBrown ) );
	#endif
}`;

/** The breath, which fills the flanks behind the elbow, and the swing of what hangs. */
const MOTION = /* glsl */`
{
	float flank = smoothstep( 0.17, 0.04, position.z ) * smoothstep( -0.24, -0.09, position.z ) * smoothstep( 0.36, 0.43, COAT_AT( coatBind ).y );
	transformed += normalize( objectNormal ) * ( coatBulge + flank * ( 1.0 - 0.75 * max( normal.y, 0.0 ) ) * coatBreath );
	#ifndef COAT_SMOOTH
		float loose = coatShade.y;
		if ( loose > 0.0 ) {
			vec3 swing = coatSwing[ int( coatShade.z * 255.0 + 0.5 ) ];
			// Each lock has its own give, and the ends rise a little as they go out.
			float give = loose * loose * ( 0.82 + 0.30 * sin( position.z * 190.0 + position.y * 120.0 ) );
			transformed += swing * give; transformed.y += dot( swing, swing ) * give * 8.0;
		}
	#endif
}`;

/** The sun on hair, leather and a wet eye; replaces the plain Lambert light. */
const LIGHT = /* glsl */`
void RE_Direct_Coat( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	float facing = dot( geometryNormal, directLight.direction );
	// Light creeps a little round a haired edge.
	float dotNL = saturate( ( facing + coatWrap ) / ( 1.0 + coatWrap ) );
	reflectedLight.directDiffuse += dotNL * directLight.color * BRDF_Lambert( material.diffuseColor );
	#ifndef COAT_LITE
	vec3 h = normalize( directLight.direction + geometryViewDir );
	float across = dot( coatStrandView, h ), glint = pow( max( 1.0 - across * across, 0.0 ), 34.0 ) * coatSheen;
	reflectedLight.directDiffuse += directLight.color * smoothstep( -0.05, 0.35, facing ) * glint * ( 0.05 + material.diffuseColor * 0.55 );
	#else
	vec3 h = normalize( directLight.direction + geometryViewDir );
	#endif
	if ( coatWet > 0.0 ) reflectedLight.directDiffuse += directLight.color * saturate( facing * 4.0 ) * coatWet * pow( saturate( dot( geometryNormal, h ) ), mix( 26.0, 420.0, coatWet ) );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Coat`;

const COLOR = /* glsl */`
vec3 coatP = vCoatBind, coatAlong = normalize( vCoatLie );
float coatFootprint = max( length( dFdx( coatP ) ), length( dFdy( coatP ) ) );
float coatFar = smoothstep( 0.0038, 0.0110, coatFootprint );
#ifdef COAT_CARDS
	// A ribbon is only where its strands are. Far off, where they run together, it thickens to hold its fullness.
	const float coatEye = 0.0; vec2 strand = texture2D( coatStrands, vCoatUv ).rg, dot_ = vCoatUv * vec2( 512.0, 256.0 );
	float blur = max( 0.0, 0.5 * log2( max( dot( dFdx( dot_ ), dFdx( dot_ ) ), dot( dFdy( dot_ ), dFdy( dot_ ) ) ) ) ), solid = strand.r * ( 1.0 + 0.24 * blur );
	diffuseColor.a = clamp( ( solid - 0.5 ) / max( fwidth( solid ), 0.0001 ) + 0.5, 0.0, 1.0 );
	if ( diffuseColor.a < 0.02 ) discard;
	coatLock = vec3( mix( 0.30, 1.0, smoothstep( 0.45, 0.85, strand.r ) ), mix( strand.g, 0.55, smoothstep( 1.5, 4.0, blur ) ), 1.0 );
#else
float coatEye = step( 0.5, vCoatSurface.y );
#endif
#ifndef COAT_CARDS
if ( coatEye < 0.5 ) coatLock = texture2D( coatLocks, vCoatUv ).rgb;
#endif
#ifdef COAT_LITE
	float coatBroad = texture( coatNoise, coatP * 2.6 ).r;
#else
	float coatBroad = coatHair( coatP, coatAlong, 3.0 ).r;
#endif
coatBroad = clamp( ( coatBroad - 0.5 ) * 2.4 + 0.5, 0.0, 1.0 );
#ifdef COAT_LITE
	float coatFine = coatBroad;
#else
	float coatFine = clamp( coatLock.g * 0.75 + ( texture( coatNoise, coatP * 7.0 ).g - 0.5 ) * 0.9 + 0.125, 0.0, 1.0 );
#endif
vec3 coatColor = coatPaint( coatP, coatFine, coatBroad, coatFar );
float coatOpen = vCoatShade.x * mix( 0.30, 1.0, coatLock.r ) * mix( 0.80, 1.0, coatLock.b );
// Longer hair is a little paler where it ends.
coatColor *= mix( 1.0, 0.72 + 0.56 * coatLock.g, COAT_STREAK );
// Leather, mouth, horn, eye.
vec3 coatLeather = coatNose * ( 0.85 + 0.35 * coatFine ), coatInner = mix( vec3( 0.105, 0.030, 0.028 ), vec3( 0.42, 0.135, 0.125 ), smoothstep( 0.35, 0.80, coatOpen ) );
#if defined( COAT_COCKER ) || defined( COAT_VIZSLA )
	coatInner = mix( coatInner, coatNose * 0.8, 0.90 * smoothstep( 0.3, 0.8, coatOpen ) );
#endif
float coatHorn = min( vCoatSurface.x, vCoatSurface.z ) * ( 1.0 - coatEye ), coatBare = vCoatSurface.x * ( 1.0 - coatHorn );
coatColor = mix( coatColor, coatLeather, coatBare );
coatColor = mix( coatColor, coatInner, vCoatSurface.z * ( 1.0 - coatHorn ) );
coatColor = mix( coatColor, coatP.y > 0.3 ? vec3( 0.62, 0.55, 0.42 ) : mix( coatNose, vec3( 0.16, 0.12, 0.09 ), 0.6 ), smoothstep( 0.4, 0.8, coatHorn ) );
coatWet = max( coatBare * ( coatP.y > 0.3 ? 0.10 : 0.03 ), vCoatSurface.z * 0.16 );
if ( coatEye > 0.5 ) {
	float turned = acos( clamp( dot( normalize( vNormal ), normalize( vCoatLieView ) ), -1.0, 1.0 ) );
	float fibre = texture( coatNoise, normalize( coatP - vec3( 0.0, 0.7364, 0.4061 ) ) * 3.0 ).g;
	vec3 iris = coatIris * mix( 0.42, 0.66, smoothstep( 0.36, 0.75, turned ) ) * ( 0.75 + 0.5 * fibre );
	coatColor = mix( vec3( 0.006, 0.005, 0.005 ), iris, smoothstep( 0.34, 0.38, turned ) );
	coatColor = mix( coatColor, vec3( 0.020, 0.013, 0.010 ), smoothstep( 0.86, 1.00, turned ) );
	coatWet = 1.0;
	// The lids are drawn on the eye itself: the upper comes down over it, the
	// lower rises a little to meet it. Both are curved, and edged with leather.
	vec3 eyeOut = normalize( vec3( sign( coatP.x ) * 0.58, 0.03, 0.81 ) ), eyeUp = normalize( vec3( 0.0, 1.0, 0.0 ) - eyeOut * eyeOut.y ), eyeAt = normalize( vCoatTangent.xyz );
	float over = dot( eyeAt, eyeUp ), along = dot( eyeAt, cross( eyeUp, eyeOut ) ), arch = 1.0 - 1.1 * along * along;
	float upper = mix( 0.62, -0.30, coatFace.z ) * arch, lower = mix( -0.62, -0.36, coatFace.z ) * arch, soft = max( fwidth( over ), 0.004 );
	float lid = max( smoothstep( upper - soft, upper + soft, over ), 1.0 - smoothstep( lower - soft, lower + soft, over ) ), edge = min( abs( over - upper ), abs( over - lower ) );
	vec3 lidWarm = coatPrimary;
	#ifdef COAT_SETTER
		lidWarm = mix( vec3( dot( lidWarm, vec3( 0.30, 0.59, 0.11 ) ) ), lidWarm, 0.66 ) * vec3( 0.95, 1.20, 1.08 );
	#endif
	vec3 lidColor = mix( lidWarm * ( 0.50 + 0.24 * fibre ), coatNose * 0.55, 1.0 - smoothstep( 0.03, 0.11, edge ) );
	coatColor = mix( coatColor, lidColor, lid ); coatWet = mix( coatWet, 0.05, lid );
	// The upper lid shades the eye beneath it.
	coatColor *= 1.0 - 0.45 * ( 1.0 - lid ) * smoothstep( 0.22, 0.0, upper - over );
}
diffuseColor.rgb = coatColor * mix( 0.42, 1.0, coatOpen );
#ifdef COAT_CARDS
	// Sun comes through loose hair, most of it at the thin ends.
	coatWrap = 0.95;
#else
	coatWrap = 0.22 * ( 1.0 - max( vCoatSurface.x, vCoatSurface.z ) );
#endif
coatSheen = coatGloss * ( 1.0 - vCoatSurface.x ) * ( 1.0 - vCoatSurface.z ) * coatOpen;
if ( coatWater.x > 0.0 && coatEye < 0.5 ) {
	// Soaked hair clings together, darker and slick, up to the water's mark.
	float soaked = coatWater.x * ( 1.0 - smoothstep( coatWater.y - 0.05, coatWater.y + 0.04, coatP.y + ( coatFine - 0.5 ) * 0.08 ) ) * ( 1.0 - vCoatSurface.z );
	diffuseColor.rgb *= 1.0 - soaked * ( 0.34 + 0.22 * ( 1.0 - coatLock.b ) ); coatSheen = mix( coatSheen, 0.75, soaked * 0.7 ); coatWet = max( coatWet, 0.16 * soaked );
}`;

const NORMAL = /* glsl */`
coatStrandView = normalize( vCoatLieView );
#ifdef COAT_CARDS
{
	// Seen from behind, a lock is lit as the far side of the same soft mass.
	vec3 facing = normalize( vViewPosition ); normal = normalize( vNormal ); normal = normalize( normal - facing * min( dot( normal, facing ), 0.0 ) * 1.7 );
}
#else
if ( coatEye < 0.5 ) {
	vec3 relief = texture2D( coatRelief, vCoatUv ).xyz * 2.0 - 1.0;
	vec3 along = normalize( vCoatTangent.xyz ), across = cross( normalize( vNormal ), along ) * vCoatTangent.w;
	normal = normalize( along * relief.x * COAT_RELIEF + across * relief.y * COAT_RELIEF + normalize( vNormal ) * max( relief.z, 0.05 ) );
}
#endif`;

/** Sky along the edge of the coat, and the sky a wet eye always holds. */
const EDGE = /* glsl */`
{
	vec3 coatView = normalize( vViewPosition );
	float edge = pow( 1.0 - saturate( dot( normal, coatView ) ), 3.0 );
	vec3 skyward = normalize( ( viewMatrix * vec4( 0.25, 1.0, 0.1, 0.0 ) ).xyz );
	totalEmissiveRadiance += diffuseColor.rgb * edge * ( 0.12 + 0.14 * saturate( dot( normal, skyward ) ) ) * vCoatShade.x * ( 1.0 - coatEye );
	if ( coatWet > 0.0 ) {
		vec3 bounced = reflect( - coatView, normal );
		totalEmissiveRadiance += vec3( 0.55, 0.66, 0.78 ) * ( coatEye > 0.5 ? smoothstep( 0.955, 0.985, dot( bounced, normalize( skyward + coatView * 0.75 ) ) ) * 0.42 * smoothstep( 0.2, 0.9, coatWet ) + 0.012 : coatWet * 0.10 * smoothstep( 0.2, 1.0, dot( bounced, skyward ) ) );
	}
}`;

/** How strongly the relief stands, and how much lock differs from lock. */
const HAIR: Record<Pattern, { relief: string; streak: string }> = {
  GSP: { relief: '1.0', streak: '0.45' },
  SETTER: { relief: '1.0', streak: '0.50' },
  COCKER: { relief: '1.0', streak: '0.50' },
  GRIFFON: { relief: '1.0', streak: '0.35' },
  POINTER: { relief: '1.0', streak: '0.40' },
  VIZSLA: { relief: '1.0', streak: '0.40' },
  BRITTANY: { relief: '1.0', streak: '0.48' },
};
/** Where the hip lies along the dog (m, bind pose), and how plainly its muscles show through its coat. */
const BUILD: Record<Pattern, { hip: string; lean: string }> = {
  GSP: { hip: '-0.2714', lean: '1.40' },
  SETTER: { hip: '-0.2823', lean: '0.86' },
  COCKER: { hip: '-0.2763', lean: '0.80' },
  GRIFFON: { hip: '-0.2787', lean: '0.54' },
  POINTER: { hip: '-0.2751', lean: '1.55' },
  VIZSLA: { hip: '-0.2702', lean: '1.60' },
  BRITTANY: { hip: '-0.2642', lean: '0.95' },
};

/** The painted coat of a sculpted dog; with `under`, the same coat on its ribbons of long hair, moved by the same motion. */
export function createSculptedCoat(coatId: CoatId, detail: SculptDetail, level: DogSculptLevel, under?: CoatMotion, youth?: Youth | null): THREE.MeshLambertMaterial {
  const paint = paintFor(coatId), hair = HAIR[paint.pattern], color = (hex: number) => ({ value: new THREE.Color(hex) });
  const material = new THREE.MeshLambertMaterial({ name: 'Dog coat' });
  material.defines = { ...material.defines, UPLAND_OWN_SHADE: '', COAT_HIP: BUILD[paint.pattern].hip, COAT_LEAN: youth ? (Number(BUILD[paint.pattern].lean) * youth.lean).toFixed(1) : BUILD[paint.pattern].lean, ...(youth ? { COAT_YOUNG: '' } : {}), [`COAT_${paint.pattern}`]: '', ...(SMOOTH.includes(paint.pattern) ? { COAT_SMOOTH: '' } : {}), COAT_RELIEF: youth ? (Number(hair.relief) * (.2 + .8 * youth.grown ** 2)).toFixed(1) : hair.relief, COAT_STREAK: under ? '0.80' : hair.streak,
    COAT_FRAY: detail === 'lite' ? '0.012' : '0.05', ...(detail === 'lite' ? { COAT_LITE: '' } : {}), ...(under ? { COAT_CARDS: '' } : {}) };
  if (under) { material.name = 'Dog hair'; material.side = THREE.DoubleSide; material.alphaToCoverage = true;
    // Its alpha says how much of a pixel a strand covers, and must not be left in the picture: the page would shine through the hair.
    material.blending = THREE.CustomBlending; material.blendSrc = THREE.OneFactor; material.blendDst = THREE.ZeroFactor; material.blendSrcAlpha = THREE.ZeroFactor; material.blendDstAlpha = THREE.OneFactor;
  }
  const motion = under ?? createCoatMotion(); material.userData.motion = motion;
  const uniforms: Record<string, THREE.IUniform> = {
    coatBreath: motion.breath, coatSwing: motion.swing, coatFace: motion.face, coatLimb: motion.limb, coatWater: motion.water,
    coatRelief: { value: level.relief }, coatLocks: { value: level.hair }, coatNoise: { value: coatNoise() }, ...(under ? { coatStrands: { value: hairCardStrands() } } : {}), coatGround: color(paint.ground), coatPrimary: color(paint.primary), coatDeep: color(paint.deep), coatAccent: color(paint.accent),
    coatNose: { value: new THREE.Color(paint.nose).lerp(new THREE.Color(paint.primary), paint.pattern === 'GSP' ? .42 : .10) }, coatIris: { value: new THREE.Color(paint.eye).multiplyScalar(paint.pattern === 'GRIFFON' ? .62 : paint.pattern === 'VIZSLA' ? 1.05 : .80).lerp(new THREE.Color(0x4a5560), youth ? .42 * (1 - youth.grown) ** 2 : 0) }, coatKind: { value: new THREE.Vector4(paint.roan, paint.solid, paint.blaze, paint.tan) }, coatGloss: { value: paint.gloss },
  };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${VERTEX_PARS}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>${MUSCLE}`)
      .replace('#include <skinnormal_vertex>', `#include <skinnormal_vertex>
vCoatTangent = vec4( normalMatrix * ( skinMatrix * vec4( coatTangent.xyz, 0.0 ) ).xyz, coatTangent.w ); vCoatUv = coatUv;
vec3 coatWay = coatLie;
if ( coatSurface.y > 0.5 ) {
	// An eye has no relief: it carries its own bind normal instead, for the lids, and its gaze is turned here.
	vCoatTangent.xyz = normal; float turn = coatFace.x, lift = coatFace.y;
	coatWay = vec3( coatWay.x, coatWay.y * cos( lift ) + coatWay.z * sin( lift ), coatWay.z * cos( lift ) - coatWay.y * sin( lift ) );
	coatWay = vec3( coatWay.x * cos( turn ) + coatWay.z * sin( turn ), coatWay.y, coatWay.z * cos( turn ) - coatWay.x * sin( turn ) );
}
vCoatLieView = normalMatrix * ( skinMatrix * vec4( coatWay, 0.0 ) ).xyz;
vCoatBind = COAT_AT( coatBind ); vCoatLie = coatLie; vCoatSurface = coatSurface; vCoatShade = coatShade;`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>${MOTION}`);

    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${FRAGMENT_PARS}`)
      .replace('#include <lights_lambert_pars_fragment>', `#include <lights_lambert_pars_fragment>${LIGHT}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${COLOR}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>${EDGE}`);
  };
  material.customProgramCacheKey = () => `dog-coat-v11:${paint.pattern}:${detail}:${under ? 'cards' : 'skin'}`;
  return material;
}
