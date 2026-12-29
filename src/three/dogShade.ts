import * as THREE from 'three';

/**
 * The dogs' shadows, worked out from their bones instead of the shadow map.
 *
 * The map covers two hundred metres. A leg is thinner than one of its texels
 * (20 cm on lite, 10 on high), and the offsets that keep the ground free of
 * speckle also push a shadow half a metre off whatever casts it, so a dog
 * stood over a loose dark patch and seemed to hover. Here each lit surface
 * asks whether the sun reaches it past the dog's own legs, trunk, neck and
 * head: sharp at the paw, softer with distance, and joined to the feet at any
 * quality.
 *
 * Every pixel of ground and grass asks, so the question is put in the eye's own
 * space (`aimDogShade`, once a drawn view): no matrices, and one comparison for
 * a dog that is not there or not between the pixel and the sun.
 *
 * It patches three's directional light, so ground, grass, stones and the
 * truck all take the same shadow. Dogs do not shade themselves or each other
 * this way (`ownShade`), and they stop casting into the map.
 */
export const DOG_SHADE_UNIFORM = 'uplandDogShade';
const OWN = 'UPLAND_OWN_SHADE';
const DOGS = 2, PARTS = 14, STRIDE = 1 + PARTS * 2;
/** Per dog: a sphere round it (radius 0 for no dog), then two ends (xyz, radius) a part. */
export const DOG_SHADE = new Float32Array(DOGS * STRIDE * 4);
/** The same, seen from the eye being drawn. The shaders read it as a small
 * texture, a row a dog: as a uniform array every material carried its own copy
 * to every draw, which cost more than the shadow did. */
export const DOG_SHADE_VIEW = new Float32Array(DOG_SHADE.length);
export const DOG_ROUND_UNIFORM = 'uplandDogRound';
/** The spheres alone, seen from the eye: all that a pixel far from a dog reads. */
export const DOG_ROUND = new Float32Array(DOGS * 4);
export const DOG_SHADE_MAP = new THREE.DataTexture(DOG_SHADE_VIEW, STRIDE, DOGS, THREE.RGBAFormat, THREE.FloatType);
DOG_SHADE_MAP.needsUpdate = true;
// Built-in materials clone their uniforms; every one of them must read this one.
DOG_SHADE_MAP.clone = () => DOG_SHADE_MAP;
/** Half the soft edge at the caster, and what it gains a metre. */
const SOFT = [.011, .02] as const;

type End = readonly [joint: string, x: number, y: number, z: number, radius: number];
const leg = (side: string): [End, End][] => [
  [[`front-${side}`, 0, 0, 0, .046], [`front-${side}-lower`, 0, 0, 0, .034]],
  [[`front-${side}-lower`, 0, 0, 0, .032], [`front-${side}-paw`, 0, -.012, .012, .020]],
  [[`hind-${side}`, 0, 0, 0, .070], [`hind-${side}-lower`, 0, 0, 0, .042]],
  [[`hind-${side}-lower`, 0, 0, 0, .038], [`hind-${side}-distal`, 0, 0, 0, .019]],
  [[`hind-${side}-distal`, 0, 0, 0, .019], [`hind-${side}-paw`, 0, -.012, .012, .020]],
];
const BODY: readonly (readonly [End, End])[] = [
  [['body', 0, .475, .20, .118], ['pelvis', 0, .0, -.12, .088]],
  [['neck', 0, 0, 0, .072], ['head', 0, 0, 0, .056]],
  [['head', 0, .005, .01, .058], ['head', 0, -.025, .165, .026]],
  [['tail', 0, 0, 0, .017], ['tail-4', 0, 0, -.06, .007]],
  ...leg('left'), ...leg('right'),
];

const at = new THREE.Vector3(), low = new THREE.Vector3(), high = new THREE.Vector3();

/** Record where a dog's parts are this frame, from its bones' world matrices. */
export function writeDogShade(slot: number, joints: Readonly<Record<string, THREE.Object3D>>, root: THREE.Object3D): void {
  if (slot >= DOGS) return;
  const start = slot * STRIDE * 4, scale = root.scale.x * (root.parent?.scale.x ?? 1);
  low.setScalar(Infinity); high.setScalar(-Infinity);
  let i = start + 4;
  for (const part of BODY) for (const [name, x, y, z, radius] of part) {
    const joint = joints[name];
    at.set(x, y, z).applyMatrix4(joint.matrixWorld);
    DOG_SHADE[i++] = at.x; DOG_SHADE[i++] = at.y; DOG_SHADE[i++] = at.z; DOG_SHADE[i++] = radius * scale;
    low.min(at); high.max(at);
  }
  DOG_SHADE[start] = (low.x + high.x) / 2; DOG_SHADE[start + 1] = (low.y + high.y) / 2; DOG_SHADE[start + 2] = (low.z + high.z) / 2;
  DOG_SHADE[start + 3] = low.distanceTo(high) / 2 + .25;
}

export function clearDogShade(slot: number): void {
  if (slot < DOGS) DOG_SHADE.fill(0, slot * STRIDE * 4, (slot + 1) * STRIDE * 4);
}

/** Turn the record to the eye about to be drawn. Its scale is always 1. */
export function aimDogShade(camera: THREE.Camera): void {
  for (let dog = 0; dog < DOGS; dog++) {
    const start = dog * STRIDE * 4;
    if (DOG_SHADE[start + 3] <= 0) { DOG_ROUND[dog * 4 + 3] = DOG_SHADE_VIEW[start + 3] = 0; continue; }
    for (let i = start; i < start + STRIDE * 4; i += 4) {
      at.set(DOG_SHADE[i], DOG_SHADE[i + 1], DOG_SHADE[i + 2]).applyMatrix4(camera.matrixWorldInverse).toArray(DOG_SHADE_VIEW, i);
      DOG_SHADE_VIEW[i + 3] = DOG_SHADE[i + 3];
    }
    for (let i = 0; i < 4; i++) DOG_ROUND[dog * 4 + i] = DOG_SHADE_VIEW[start + i];
    DOG_SHADE_MAP.needsUpdate = true;
  }
}

/** Keep a dog's own materials out of this shadow. */
export function ownShade(material: THREE.Material): void {
  if (material.defines?.[OWN] !== undefined) return;
  material.defines = { ...material.defines, [OWN]: '' }; material.needsUpdate = true;
}

const GLSL = /* glsl */`
uniform highp sampler2D ${DOG_SHADE_UNIFORM};
uniform vec4 ${DOG_ROUND_UNIFORM}[${DOGS}];
/** How much of the sun reaches \`p\` past the dogs, \`sun\` pointing at it, both in view space. */
float uplandPastDogs( vec3 p, vec3 sun ) {
	float lit = 1.0;
	for ( int dog = 0; dog < ${DOGS}; dog ++ ) {
		vec4 round = ${DOG_ROUND_UNIFORM}[ dog ];
		if ( round.w <= 0.0 ) continue;
		vec3 to = round.xyz - p;
		float along = dot( to, sun );
		if ( along < - round.w || dot( to, to ) - along * along > round.w * round.w ) continue;
		for ( int i = 0; i < ${PARTS}; i ++ ) {
			vec4 a = texelFetch( ${DOG_SHADE_UNIFORM}, ivec2( 1 + i * 2, dog ), 0 ), b = texelFetch( ${DOG_SHADE_UNIFORM}, ivec2( 2 + i * 2, dog ), 0 );
			// The nearest the sun's ray comes to the part's middle line.
			vec3 v = b.xyz - a.xyz, w = p - a.xyz;
			float bb = dot( sun, v ), c = dot( v, v ), d = dot( sun, w ), e = dot( v, w );
			float s = clamp( ( e - bb * d ) / max( c - bb * bb, 1e-6 ), 0.0, 1.0 );
			float t = max( s * bb - d, 0.0 );
			s = clamp( ( e + t * bb ) / max( c, 1e-6 ), 0.0, 1.0 );
			float gap = length( w + sun * t - v * s ) - mix( a.w, b.w, s ), soft = ${SOFT[0]} + ${SOFT[1]} * t;
			lit = min( lit, smoothstep( - soft, soft, gap ) );
		}
	}
	return lit;
}`;
const MARK = '// upland dog shade';
const LOOKUP = 'directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';
const APPLY = `${LOOKUP}
		#ifndef ${OWN}
		directLight.color *= uplandPastDogs( geometryPosition, directLight.direction );
		#endif`;

/** Patch three's sunlight. Runs before any material compiles; returns false,
 * changing nothing, if three's chunks no longer read as expected. */
export function installDogShade(
  chunks: Record<string, string> = THREE.ShaderChunk as unknown as Record<string, string>,
  lib: Record<string, { uniforms: Record<string, THREE.IUniform> }> = THREE.ShaderLib as unknown as Record<string, { uniforms: Record<string, THREE.IUniform> }>,
): boolean {
  const pars = chunks.lights_pars_begin, begin = chunks.lights_fragment_begin;
  if (pars === undefined || !begin?.includes(LOOKUP) || !begin.includes('vec3 geometryPosition')) return false;
  if (!pars.includes(MARK)) {
    chunks.lights_pars_begin = `${pars}\n${MARK}${GLSL}`;
    chunks.lights_fragment_begin = begin.replace(LOOKUP, APPLY);
  }
  for (const shader of Object.values(lib)) {
    shader.uniforms[DOG_SHADE_UNIFORM] = { value: DOG_SHADE_MAP }; shader.uniforms[DOG_ROUND_UNIFORM] = { value: DOG_ROUND };
  }
  return true;
}
