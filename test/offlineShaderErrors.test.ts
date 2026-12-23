import { describe, expect, it } from 'vitest';
import { isShaderProgramFailure, shaderProgramFailures } from '../tools3d/offline-shader-errors.mjs';

const fragmentFailure = `THREE.WebGLProgram: Shader Error 0 - VALIDATE_STATUS false

Material Name: 
Material Type: MeshLambertMaterial

Program Info Log: Fragment shader is not compiled.

FRAGMENT

ERROR: 0:363: 'patch' : Illegal use of reserved word
ERROR: 0:363: 'patch' : syntax error`;

describe('offline shader program failure classifier', () => {
  it('detects the fragment compilation failure from the raw first-run log', () => {
    expect(isShaderProgramFailure(fragmentFailure)).toBe(true);
    expect(shaderProgramFailures([fragmentFailure])).toEqual([fragmentFailure]);
  });

  it('detects link failures across materials and validate statuses, preserving the raw message', () => {
    const concreteLinkFailure = 'THREE.WebGLProgram: Shader Error 1282 - VALIDATE_STATUS true\n\n'
      + 'Material Name: terrain\nMaterial Type: MeshStandardMaterial\n\n'
      + 'Program Info Log: Vertex shader is not compiled.\n\nVERTEX\nERROR: 0:4: syntax error';
    expect(isShaderProgramFailure(concreteLinkFailure)).toBe(true);
    expect(shaderProgramFailures([concreteLinkFailure])).toEqual([concreteLinkFailure]);
  });

  it('leaves expected warnings and missing-asset/network noise distinguishable', () => {
    const noise = [
      'THREE.WebGLProgram: Program Info Log: non-fatal driver note',
      'THREE.BufferGeometry.toNonIndexed(): BufferGeometry is already non-indexed.',
      '<meta name="apple-mobile-web-app-capable" content="yes"> is deprecated. Please include <meta name="mobile-web-app-capable" content="yes">',
      'Failed to load resource: net::ERR_FAILED',
      'Quail Fields woody kit unavailable (sand-plum); using simple visible fallback. TypeError: Failed to fetch',
      'net::ERR_ABORTED',
    ];
    expect(noise.every(message => !isShaderProgramFailure(message))).toBe(true);
    expect(shaderProgramFailures(noise)).toEqual([]);
  });
});
