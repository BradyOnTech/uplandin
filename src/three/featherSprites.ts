import type * as THREE from 'three';

/**
 * Shared look for both loose-feather systems (the 900 ms hit burst and the
 * longer drifting/grounded feathers). One compiled material program per
 * system, no textures and no per-shot shader work.
 *
 * Every point carries:
 *   featherTurn  — in-plane rocking/tumble angle, radians
 *   featherRoll  — apparent vane width (1 face-on, small edge-on)
 *   featherShade — sun/sky/ground shading multiplier
 *   featherAlpha — individual opacity
 *   featherSize  — individual size multiplier on the material's point size
 *
 * The shape is a tapered, slightly asymmetric vane with a thin quill, a pale
 * central rachis and fine barb striation. A rotated square point sprite is
 * only a carrier: the discard makes the square itself never visible.
 */
export function applyFeatherSpriteShader(material: THREE.PointsMaterial, cacheKey = 'uplandin-feather-sprite-v2'): void {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float featherAlpha;
attribute float featherSize;
attribute float featherTurn;
attribute float featherRoll;
attribute float featherShade;
varying float vFeatherAlpha;
varying float vFeatherTurn;
varying float vFeatherRoll;
varying float vFeatherShade;`)
      .replace('gl_PointSize = size;', `gl_PointSize = size * featherSize;
	vFeatherAlpha = featherAlpha;
	vFeatherTurn = featherTurn;
	vFeatherRoll = clamp(featherRoll, 0.18, 1.0);
	vFeatherShade = featherShade;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vFeatherAlpha;
varying float vFeatherTurn;
varying float vFeatherRoll;
varying float vFeatherShade;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
	// Top is +1, quill is -1. Rotate the point square into the feather's
	// rocking frame, then squeeze x to show the vane turning edge-on.
	vec2 fp = 1.0 - gl_PointCoord * 2.0;
	float fc = cos(vFeatherTurn), fs = sin(vFeatherTurn);
	fp = mat2(fc, -fs, fs, fc) * fp;
	fp.x /= max(0.18, vFeatherRoll);
	if (abs(fp.y) > 0.94) discard;
	// Thin quill low down, broad vane above it, asymmetric leading/trailing
	// edges, and a rounded tip drawn to a soft point.
	float fVane = smoothstep(-0.70, -0.34, fp.y) * (1.0 - 0.86 * smoothstep(0.10, 0.94, fp.y));
	float fSide = fp.x >= 0.0 ? 1.0 : 0.76;
	float fQuill = 0.050 * (1.0 - smoothstep(-0.60, -0.28, fp.y));
	float fHalf = max(fQuill, 0.43 * fVane * fSide);
	if (fHalf <= 0.001 || abs(fp.x) > fHalf) discard;
	float fVaneK = clamp(abs(fp.x) / fHalf, 0.0, 1.0);
	float fEdge = smoothstep(0.0, 0.24, 1.0 - fVaneK);
	float fShaft = (1.0 - smoothstep(0.035, 0.13, abs(fp.x)))
		* smoothstep(-0.94, -0.82, fp.y) * (1.0 - smoothstep(0.42, 0.94, fp.y));
	float fBarb = 0.5 + 0.5 * sin(fp.y * 21.0 + fVaneK * 10.0 - fp.x * 17.0);
	float fShade = clamp(vFeatherShade, 0.25, 1.3);
	vec3 fColor = diffuseColor.rgb * fShade * (0.80 + 0.20 * fBarb + 0.10 * fp.y);
	fColor = mix(fColor, fColor * 1.20 + vec3(0.035, 0.027, 0.015), fShaft * 0.55);
	diffuseColor.rgb = fColor + vec3(0.075, 0.062, 0.040) * fShade * fEdge * 0.22;
	diffuseColor.a *= vFeatherAlpha * fEdge;`);
  };
  material.customProgramCacheKey = () => cacheKey;
  material.needsUpdate = true;
}
