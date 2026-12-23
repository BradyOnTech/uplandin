import type { Career } from './career';
import { hunterCareerProgress } from './careerProgress';
import { huntingDoctrine } from './huntDoctrine';
import { commitQuickLaunch } from './huntPreparation';
import { parseHuntChallenge, type HuntChallenge } from './huntChallenge';
import { hunterXpForLevel, TWO_DOG_LEVEL } from './progression';
import type { QuickConfig } from './quick';

export type PreparationMode = 'quick' | 'career';

/** Read-only Career brace unlock state from existing hunter progression. */
export interface BraceProgression {
  unlocked: boolean;
  hunterLevel: number;
  unlockLevel: number;
  remainingXp: number;
}

export function braceProgression(career: Career): BraceProgression {
  const outlook = hunterCareerProgress(career);
  if (outlook.level >= TWO_DOG_LEVEL) {
    return { unlocked: true, hunterLevel: outlook.level, unlockLevel: TWO_DOG_LEVEL, remainingXp: 0 };
  }
  // The saved level is authoritative (old saves may have partial XP). Count
  // the rest of this level through unlocking at TWO_DOG_LEVEL.
  let remainingXp = outlook.progress?.remaining ?? 0;
  for (let level = outlook.level + 1; level < TWO_DOG_LEVEL; level++) remainingXp += hunterXpForLevel(level);
  return { unlocked: false, hunterLevel: outlook.level, unlockLevel: TWO_DOG_LEVEL, remainingXp };
}

/** Quick Hunt's kennel link: the Dog step at Second dog, without changing saves. */
export function quickSecondDogHref(): string {
  return './prepare3d.html?mode=quick&step=dog&focus=second-dog';
}

/** Training Grounds' kennel link: Honor a point in Career for this dog. */
export function honorPracticeHref(dogId: string): string {
  const params = new URLSearchParams({ mode: 'career', training: 'honoring', trainee: dogId, step: 'dog' });
  return `./training3d.html?${params}`;
}

/** Training Grounds' returning link, keeping the kennel step when it was used. */
export function trainingReturnHref(mode: PreparationMode, backToDog: boolean): string {
  return `./prepare3d.html?mode=${mode}${backToDog ? '&step=dog' : ''}`;
}

/** Loaded is a preserve-day Quick option, never a Career difficulty or preference. */
export function preparationChallenge(mode: PreparationMode, value: string | null | undefined): HuntChallenge {
  const parsed = parseHuntChallenge(value);
  return mode === 'career' && parsed === 'loaded' ? 'balanced' : parsed;
}

/**
 * One-off Home shortcut: launch a shotgun Loaded field on the last Quick
 * property without writing the Quick save, method or challenge preference.
 * The explicit query parameters are read only for this visit.
 */
export function loadedFieldShortcutHref(last: QuickConfig): string {
  const areaId = huntingDoctrine(last.areaId).spatialEncounter ? last.areaId : 'quail-fields';
  const result = commitQuickLaunch({ ...last, areaId, huntingMethod: 'shotgun' });
  if (!result.ok) return './prepare3d.html?mode=quick&step=day&challenge=loaded';
  const url = new URL(result.href, 'https://uplandin.invalid/');
  url.searchParams.set('method', 'shotgun');
  url.searchParams.set('area', areaId);
  url.searchParams.set('challenge', 'loaded');
  url.searchParams.set('tod', 'morning');
  url.searchParams.set('dog', 'generated');
  return `./${url.pathname.replace(/^\//, '')}${url.search}`;
}
