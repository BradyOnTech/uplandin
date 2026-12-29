import { brittanyAppearance, isBrittanyCoatId, type BrittanyAppearance, type BrittanyCoatId } from './brittany';
import { englishCockerAppearance, isEnglishCockerCoatId, type EnglishCockerAppearance, type EnglishCockerCoatId } from './englishCocker';
import { englishPointerAppearance, isEnglishPointerCoatId, type EnglishPointerAppearance, type EnglishPointerCoatId } from './englishPointer';
import { englishSetterAppearance, type EnglishSetterAppearance, type EnglishSetterCoatId } from './englishSetter';
import { germanShorthairedPointerAppearance, type GermanShorthairedPointerAppearance, type GspCoatId } from './germanShorthairedPointer';
import { isVizslaCoatId, vizslaAppearance, type VizslaAppearance, type VizslaCoatId } from './vizsla';

/**
 * The plain bodies come in three builds: smooth, feathered and rough. Until
 * its own sculpt arrives a breed wears the build nearest its own, in its own
 * colours: a pointer or a Vizsla the shorthair's, a cocker or a Brittany the
 * setter's.
 */
export type SmoothCoatId = GspCoatId | EnglishPointerCoatId | VizslaCoatId;
export type FeatheredCoatId = EnglishSetterCoatId | EnglishCockerCoatId | BrittanyCoatId;

export function smoothAppearance(id: SmoothCoatId): GermanShorthairedPointerAppearance | EnglishPointerAppearance | VizslaAppearance {
  return isEnglishPointerCoatId(id) ? englishPointerAppearance(id) : isVizslaCoatId(id) ? vizslaAppearance(id) : germanShorthairedPointerAppearance(id);
}

export function featheredAppearance(id: FeatheredCoatId): EnglishSetterAppearance | EnglishCockerAppearance | BrittanyAppearance {
  return isEnglishCockerCoatId(id) ? englishCockerAppearance(id) : isBrittanyCoatId(id) ? brittanyAppearance(id) : englishSetterAppearance(id);
}
