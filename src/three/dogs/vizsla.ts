import type { GermanShorthairedPointerAppearance } from './germanShorthairedPointer';

/**
 * The coat family for the Vizsla: one golden rust all over, in its darker and
 * paler shades. Its nose, lids and eyes blend with the coat and are never
 * black. The ids are its own, since a coat also names its breed.
 */
export const VIZSLA_COAT_IDS = ['vizsla-golden-rust', 'vizsla-dark-rust', 'vizsla-sandy'] as const;
export type VizslaCoatId = (typeof VIZSLA_COAT_IDS)[number];

export interface VizslaAppearance extends Omit<GermanShorthairedPointerAppearance, 'id'> { id: VizslaCoatId }

const APPEARANCES: Record<VizslaCoatId, VizslaAppearance> = {
  'vizsla-golden-rust': {
    id: 'vizsla-golden-rust', label: 'Golden rust', pattern: 'solid', headBlaze: false,
    ground: 0xb5703c, groundDim: 0x98552d, legShade: 0x9f5b31, pawShade: 0x8a4c28,
    primary: 0xa7622e, primaryDeep: 0x71381b, nose: 0x8d5341, eye: 0x7e4b22, markingEmissive: 0x4f2a12, markingEmissiveIntensity: .2,
  },
  'vizsla-dark-rust': {
    id: 'vizsla-dark-rust', label: 'Dark rust', pattern: 'solid', headBlaze: false,
    ground: 0x91552d, groundDim: 0x774023, legShade: 0x7d4526, pawShade: 0x6b3a20,
    primary: 0x864a26, primaryDeep: 0x572a16, nose: 0x774435, eye: 0x6d3f1d, markingEmissive: 0x3f2010, markingEmissiveIntensity: .2,
  },
  'vizsla-sandy': {
    id: 'vizsla-sandy', label: 'Sandy gold', pattern: 'solid', headBlaze: false,
    ground: 0xcb9358, groundDim: 0xb07a43, legShade: 0xb67f48, pawShade: 0xa06c3b,
    primary: 0xc08347, primaryDeep: 0x8b5628, nose: 0x9b6350, eye: 0x8a5a2b, markingEmissive: 0x5a3818, markingEmissiveIntensity: .2,
  },
};

export function isVizslaCoatId(value: string | null | undefined): value is VizslaCoatId {
  return VIZSLA_COAT_IDS.includes(value as VizslaCoatId);
}

export function vizslaAppearance(id: VizslaCoatId): VizslaAppearance {
  return APPEARANCES[id];
}
