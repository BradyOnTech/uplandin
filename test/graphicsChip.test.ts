import { describe, expect, it } from 'vitest';
import { chipFor, graphicsAdvice, graphicsChip } from '../src/three/graphicsChip';

describe('which chip draws the field', () => {
  it.each([
    ['ANGLE (Intel, Intel(R) UHD Graphics (0x0000A7A8) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'built-in'],
    ['ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A6) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'built-in'],
    ['Mesa Intel(R) UHD Graphics 620 (KBL GT2)', 'built-in'],
    ['Intel(R) HD Graphics 400, or similar', 'built-in'],
    ['ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'built-in'],
    ['ANGLE (AMD, AMD Radeon(TM) Vega 8 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'built-in'],
    ['ANGLE (AMD, Radeon RX Vega 56 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'capable'],
    ['ANGLE (AMD, AMD Radeon RX 6600 (0x000073FF) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'capable'],
    ['ANGLE (Intel, Intel(R) Arc(TM) A750 Graphics (0x000056A1) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'capable'],
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 6GB Laptop GPU (0x000025EC) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'capable'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 'capable'],
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'software'],
    ['llvmpipe (LLVM 15.0.7, 256 bits)', 'software'],
    ['', 'unknown'],
  ] as const)('%s is %s', (name, chip) => expect(chipFor(name)).toBe(chip));

  it('claims nothing where there is no page to ask through', () => expect(graphicsChip()).toBe('unknown'));

  it('gives advice only where the player can act on it', () => {
    const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
    expect(graphicsAdvice('built-in', windows)).toContain('High performance');
    expect(graphicsAdvice('built-in', mac)).toBeNull();
    expect(graphicsAdvice('capable', windows)).toBeNull();
    expect(graphicsAdvice('unknown', windows)).toBeNull();
    expect(graphicsAdvice('software', mac)).toContain('graphics acceleration');
    expect(graphicsAdvice('software', 'Mozilla/5.0 (Linux; Android 16) Mobile')).toBeNull();
  });
});
