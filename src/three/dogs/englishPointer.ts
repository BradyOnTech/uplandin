import type { GermanShorthairedPointerAppearance } from './germanShorthairedPointer';

/**
 * The coat family for the English Pointer, a field-bred one: a clean white
 * dog coloured only on the ears and round the eyes, or white all over with
 * freckled ears. The ids are its own, since a coat also names its breed.
 */
export const ENGLISH_POINTER_COAT_IDS = ['pointer-orange-white', 'pointer-white', 'pointer-liver-white', 'pointer-lemon-white', 'pointer-black-white'] as const;
export type EnglishPointerCoatId = (typeof ENGLISH_POINTER_COAT_IDS)[number];

export interface EnglishPointerAppearance extends Omit<GermanShorthairedPointerAppearance, 'id'> {
  id: EnglishPointerCoatId;
  /** A white head, with colour only as freckles on the ears. */
  whiteHead?: true;
}

const WHITE = { pattern: 'patched', headBlaze: true, ground: 0xf2ede4, groundDim: 0xd6cdc0, legShade: 0xcbc1b3, pawShade: 0xb5a999 } as const;

const APPEARANCES: Record<EnglishPointerCoatId, EnglishPointerAppearance> = {
  'pointer-orange-white': {
    id: 'pointer-orange-white', label: 'Orange and white', ...WHITE,
    primary: 0xb0602a, primaryDeep: 0x70361a, nose: 0x7d5247, eye: 0x7a4e27, markingEmissive: 0x5b3214, markingEmissiveIntensity: .2,
  },
  'pointer-white': {
    id: 'pointer-white', label: 'White, freckled ears', ...WHITE, whiteHead: true,
    primary: 0x9a5a35, primaryDeep: 0x64351d, nose: 0x82594d, eye: 0x6c4524, markingEmissive: 0x4a2a14, markingEmissiveIntensity: .18,
  },
  'pointer-liver-white': {
    id: 'pointer-liver-white', label: 'Liver and white', ...WHITE,
    primary: 0x5e3526, primaryDeep: 0x341d16, nose: 0x553429, eye: 0x7a4c24, markingEmissive: 0x251713, markingEmissiveIntensity: .18,
  },
  'pointer-lemon-white': {
    id: 'pointer-lemon-white', label: 'Lemon and white', ...WHITE,
    primary: 0xc99a58, primaryDeep: 0x936734, nose: 0x8c6153, eye: 0x7c5329, markingEmissive: 0x5a4020, markingEmissiveIntensity: .2,
  },
  'pointer-black-white': {
    id: 'pointer-black-white', label: 'Black and white', ...WHITE,
    primary: 0x232529, primaryDeep: 0x0e1012, nose: 0x0e0f11, eye: 0x643a1b, markingEmissive: 0x101214, markingEmissiveIntensity: .14,
  },
};

export function isEnglishPointerCoatId(value: string | null | undefined): value is EnglishPointerCoatId {
  return ENGLISH_POINTER_COAT_IDS.includes(value as EnglishPointerCoatId);
}

export function englishPointerAppearance(id: EnglishPointerCoatId): EnglishPointerAppearance {
  return APPEARANCES[id];
}
