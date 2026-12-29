import type { EnglishSetterAppearance } from './englishSetter';

/**
 * The coat family for the American Brittany: orange or liver with white, in
 * clear patches or roan. Its nose is tan or brown, never black. The ids are
 * its own, since a coat also names its breed. Before the sculpted body arrives it
 * borrows the setter's plain one, so its colours fill the setter's roles.
 */
export const BRITTANY_COAT_IDS = ['brittany-orange-white', 'brittany-liver-white', 'brittany-orange-roan', 'brittany-liver-roan'] as const;
export type BrittanyCoatId = (typeof BRITTANY_COAT_IDS)[number];

export interface BrittanyAppearance extends Omit<EnglishSetterAppearance, 'id'> {
  id: BrittanyCoatId;
  /** Clear white between the patches, or white and coloured hairs mixed. */
  pattern: 'patched' | 'roan';
}

const GROUND = { ground: 0xefe8dc, groundDim: 0xd2c7b6, legShade: 0xc6b8a4, pawShade: 0xae9d88 } as const;
const ORANGE = { primary: 0xb05a27, primaryDeep: 0x713516, nose: 0x6b4334, eye: 0x7a4a21, markingEmissive: 0x5c2f13, markingEmissiveIntensity: .24 } as const;
const LIVER = { primary: 0x5f3324, primaryDeep: 0x361c14, nose: 0x452a20, eye: 0x744722, markingEmissive: 0x35190f, markingEmissiveIntensity: .24 } as const;

const APPEARANCES: Record<BrittanyCoatId, BrittanyAppearance> = {
  'brittany-orange-white': { id: 'brittany-orange-white', label: 'Orange and white', pattern: 'patched', ...GROUND, ...ORANGE },
  'brittany-liver-white': { id: 'brittany-liver-white', label: 'Liver and white', pattern: 'patched', ...GROUND, ...LIVER },
  'brittany-orange-roan': { id: 'brittany-orange-roan', label: 'Orange roan', pattern: 'roan', ...GROUND, ...ORANGE },
  'brittany-liver-roan': { id: 'brittany-liver-roan', label: 'Liver roan', pattern: 'roan', ...GROUND, ...LIVER },
};

export function isBrittanyCoatId(value: string | null | undefined): value is BrittanyCoatId {
  return BRITTANY_COAT_IDS.includes(value as BrittanyCoatId);
}

export function brittanyAppearance(id: BrittanyCoatId): BrittanyAppearance {
  return APPEARANCES[id];
}
