/**
 * Three.js logs genuine shader compile/link failures from WebGLProgram when
 * LINK_STATUS is false, via its error() helper (console.error). The message
 * starts with "THREE.WebGLProgram: Shader Error" and includes the material,
 * program info log and compiler/linker diagnostics.
 *
 * Match only that failure signature so non-fatal Program Info Log warnings,
 * deprecation notices, geometry notices and expected missing-asset/network
 * noise stay distinguishable. Returned messages are the original strings,
 * preserving their exact case and full multiline diagnostics for evidence.
 */
const SHADER_PROGRAM_FAILURE = /\bTHREE\.WebGLProgram:\s*Shader\s+Error\b/i;

export function isShaderProgramFailure(message) {
  return typeof message === 'string' && SHADER_PROGRAM_FAILURE.test(message);
}

export function shaderProgramFailures(messages) {
  return messages.filter(isShaderProgramFailure);
}
