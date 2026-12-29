import type { EnglishSetterAppearance } from './englishSetter';

/**
 * The coat family for the English Cocker Spaniel, the flushing dog. The ids
 * are its own: a coat also names its breed. Before the sculpted body arrives
 * it borrows the setter's plain one, so its colours fill the setter's roles.
 */
export const ENGLISH_COCKER_COAT_IDS = ['cocker-blue-roan', 'cocker-liver-roan', 'cocker-orange-roan', 'cocker-golden', 'cocker-black'] as const;
export type EnglishCockerCoatId = (typeof ENGLISH_COCKER_COAT_IDS)[number];

export interface EnglishCockerAppearance extends Omit<EnglishSetterAppearance, 'id'> {
  id: EnglishCockerCoatId;
  /** Colour and white hairs mixed over the body, or one colour all over. */
  pattern: 'roan' | 'solid';
}

const APPEARANCES: Record<EnglishCockerCoatId, EnglishCockerAppearance> = {
  'cocker-blue-roan': {
    id: 'cocker-blue-roan', label: 'Blue roan', pattern: 'roan', ground: 0xc9c9c6, groundDim: 0x9fa3a6, legShade: 0xa7aaab, pawShade: 0x8d9092,
    primary: 0x20242a, primaryDeep: 0x0e1013, nose: 0x0d0e10, eye: 0x6b3f1e, markingEmissive: 0x12161a, markingEmissiveIntensity: .2,
  },
  'cocker-liver-roan': {
    id: 'cocker-liver-roan', label: 'Liver roan', pattern: 'roan', ground: 0xd9cfc0, groundDim: 0xb6a593, legShade: 0xb8a792, pawShade: 0x9c8872,
    primary: 0x5a3023, primaryDeep: 0x331a13, nose: 0x3a211a, eye: 0x8a5426, markingEmissive: 0x35190f, markingEmissiveIntensity: .24,
  },
  'cocker-orange-roan': {
    id: 'cocker-orange-roan', label: 'Orange roan', pattern: 'roan', ground: 0xeee4d3, groundDim: 0xd2bf9f, legShade: 0xd0b48c, pawShade: 0xba9a71,
    primary: 0xb8662c, primaryDeep: 0x7b3a18, nose: 0x2a1b15, eye: 0x7c4a22, markingEmissive: 0x6b3416, markingEmissiveIntensity: .28,
  },
  'cocker-golden': {
    id: 'cocker-golden', label: 'Golden', pattern: 'solid', ground: 0xc48745, groundDim: 0xa56c34, legShade: 0xa66d36, pawShade: 0x8d592b,
    primary: 0xb87434, primaryDeep: 0x7d451c, nose: 0x1a1210, eye: 0x6f431f, markingEmissive: 0x5c3214, markingEmissiveIntensity: .26,
  },
  'cocker-black': {
    id: 'cocker-black', label: 'Black', pattern: 'solid', ground: 0x24262a, groundDim: 0x191b1e, legShade: 0x1d1f22, pawShade: 0x16181a,
    primary: 0x1f2125, primaryDeep: 0x0d0e10, nose: 0x0b0c0d, eye: 0x613818, markingEmissive: 0x101316, markingEmissiveIntensity: .2,
  },
};

export function isEnglishCockerCoatId(value: string | null | undefined): value is EnglishCockerCoatId {
  return ENGLISH_COCKER_COAT_IDS.includes(value as EnglishCockerCoatId);
}

export function englishCockerAppearance(id: EnglishCockerCoatId): EnglishCockerAppearance {
  return APPEARANCES[id];
}
