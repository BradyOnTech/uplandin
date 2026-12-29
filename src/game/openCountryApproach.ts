import { HUNT_CHALLENGES, type HuntChallenge } from './huntChallenge';
import { PROPERTY_PX_TO_M } from './worldUnits';

/** These wary covey birds keep their own runner, wind and slope behavior. */
export function usesOpenCountryWalkIn(speciesId: string): boolean {
  return speciesId === 'sharptail' || speciesId === 'chukar' || isRestless(speciesId);
}

/** Huns and prairie chickens hold for a hunter who comes straight to the
 * point and go up on one who dawdles. Until December 2026 they had no time
 * at all: they left a few seconds after any point, however he came. */
const isRestless = (speciesId: string): boolean => speciesId === 'hun' || speciesId === 'prairie-chicken';

/** A quietly approached point holds well inside the wild-rise radius, so the
 * hunter walks in past the dog and the covey goes up close (the October 2026
 * playtest found rises at 13-20 m read as specks). How close is the covey's
 * own temperament: `disposition` is its seeded 0..1 roll, so some let him
 * right in and some go at the edge of it. One share for every covey put
 * them all up at the same middling distance. Running gets the whole radius.
 * Property units are yards; challenge applies here just as it does for quail
 * and pheasant. */
export const OPEN_COUNTRY_QUIET_SCALE: Readonly<Record<string, readonly [closest: number, widest: number]>> = {
  chukar: [.22, .56], sharptail: [.06, .6], hun: [.3, .3], 'prairie-chicken': [.34, .34],
};
export function openCountryPointRadius(speciesId: string, radius: number, challenge: HuntChallenge, running: boolean, disposition = .5): number {
  const span = OPEN_COUNTRY_QUIET_SCALE[speciesId];
  const quietScale = running || !span ? 1 : span[0] + (span[1] - span[0]) * Math.min(1, Math.max(0, disposition));
  return radius * quietScale * HUNT_CHALLENGES[challenge].approach;
}

/** The jumpiest coveys, by their seeded roll, give much less time. */
const JUMPY_COVEY = .85;

/** Give one finite world-scale walk-in, not a fresh nerve roll. The ordinary
 * field walk is 2.2 m/s on the level. The time covers noticing the point,
 * and a walk that climbs or goes round something: with nine tenths of a
 * straight level walk and none for noticing, half the points in the open
 * country went up before the hunter arrived (December 2026). Wild grants
 * much less. Even a handler who stays distant exhausts this allowance. */
export function pointWalkInAllowanceMs(distanceM: number, quietRadius: number, challenge: HuntChallenge, speciesId = '', disposition = .5): number {
  if (!Number.isFinite(distanceM)) return 0;
  const gapM = Math.max(0, distanceM - quietRadius * PROPERTY_PX_TO_M);
  const [share, noticeMs, mostMs] = challenge === 'relaxed' ? [1.4, 7000, 34000]
    : challenge === 'wild' ? [.25, 0, 18000] : [1.25, 5000, 28000];
  // Now and then a covey will not wait for anyone: birds can still surprise you.
  const patience = (isRestless(speciesId) ? .75 : 1) * (challenge === 'balanced' && disposition > JUMPY_COVEY ? .4 : 1);
  return Math.min(mostMs, noticeMs + gapM / 2.2 * 1000 * share) * patience;
}
