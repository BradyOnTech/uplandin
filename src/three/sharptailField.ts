import type { Month } from '../game/season';

/**
 * Sharptail Prairie's departures from the shared field-conditions year and
 * weather layer. Kept in one place so the prairie's September green, warm
 * bleached tips and wind-scoured winter snow stay explicit and testable
 * without branching any other ground.
 *
 * September stays cured on the open shoulders; only the sheltered swales
 * and draws (low sky openness in the ground-light map) flush green. Snow
 * reads from the same map and the surface normal: exposed crowns scour
 * down to grass, lee slopes and hollows gather directional drifts, and
 * hollows/shade carry a cool blue cast.
 */
export const SHARPTAIL_SEASON: Readonly<Partial<Record<Month, {
  tint?: [number, number, number];
  saturation?: number;
  bleach?: number;
  swales?: number;
  snow?: number;
}>>> = {
  // Late-summer green is limited to the swale pockets by the shader mask;
  // the uplands keep a warm, lightly cured straw with bleached tips.
  September: { tint: [.02, -.005, -.04], saturation: -.1, bleach: .02, swales: .92, snow: 0 },
  // Bluestem is copper, not ember: the shared October peak burned orange on
  // hillsides that are nothing but bluestem.
  October: { tint: [-.055, .02, .03], saturation: -.08 },
  // The Coteau carries a little snow into November and whitens through winter.
  November: { snow: .12 },
  December: { snow: .42 },
  January: { snow: .62 },
};

/** Sky openness thresholds for Sharptail's September green pockets
 * (0 closed hollow .. 1 open shoulder). Green reaches full strength at or
 * below `openGreen`, and fades out by `openCured`. */
export const SHARPTAIL_GREEN_POCKET = { openGreen: .775, openCured: .885 } as const;

/** Snow drift sampling in metres and cover range. */
export const SHARPTAIL_SNOW = {
  alongM: 12.0,
  acrossM: 3.4,
  fineAlongM: 3.6,
  fineAcrossM: 1.25,
  coverLow: .22,
  coverHigh: .62,
  plantPoke: .72,
} as const;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** CPU mirrors of the Sharptail-only shader masks, for tests and reviewers. */
export function sharptailGreenPocket(open: number): number {
  return 1 - smoothstep(SHARPTAIL_GREEN_POCKET.openGreen, SHARPTAIL_GREEN_POCKET.openCured, open);
}

export function sharptailSnowHold(open: number, crest: number, lee: number, facing = 1): number {
  const hollow = 1 - smoothstep(.70, .865, open);
  const exposed = smoothstep(.80, .96, open) * (.35 + .65 * smoothstep(-.05, .42, crest));
  return smoothstep(.35, .78, facing) * (.95 + lee * .38 + hollow * .30 - exposed * .50);
}

/** 0 lit .. 1 cool hollow-shade snow colour weight. */
export function sharptailSnowCool(open: number, crest: number, sunward: number): number {
  const hollow = 1 - smoothstep(.70, .865, open);
  return Math.min(1, Math.max(0, hollow * .85 + (1 - sunward) * .42 - Math.max(crest, 0) * .30));
}

/** GLSL helpers for Sharptail-only branches of the shared field shader.
 * The caller supplies the ground-light map values (open, crest) and the
 * weather uniforms; no extra texture fetch or separate shader is added. */
export const SHARPTAIL_FIELD_GLSL = /* glsl */`
float sharptailGreenPocket(float open) {
  return 1.0 - smoothstep(${SHARPTAIL_GREEN_POCKET.openGreen.toFixed(3)}, ${SHARPTAIL_GREEN_POCKET.openCured.toFixed(3)}, open);
}
float sharptailWarmTip(float above) {
  return smoothstep(.08, .55, above);
}
vec3 sharptailSnowColor(float hollow, float sunward, float crest) {
  float cool = clamp(hollow * .85 + (1.0 - sunward) * .42 - max(crest, 0.0) * .30, 0.0, 1.0);
  return mix(vec3(.88, .91, .965), vec3(.64, .75, .92), cool * .70);
}
/** Wind-shaped snow cover: scoured on open crowns, gathered on lee slopes
 * and in hollows. lee is -1 windward .. +1 lee, driftN 0..1 along-wind
 * drift noise. */
float sharptailSnowCover(float facing, float open, float crest, float lee, float driftN, float snowAmount, float surface, float plant) {
  float hollow = 1.0 - smoothstep(.70, .865, open);
  float exposed = smoothstep(.80, .96, open) * (.35 + .65 * smoothstep(-.05, .42, crest));
  float hold = smoothstep(.35, .78, facing) * (0.95 + lee * .38 + hollow * .30 - exposed * .50);
  float snow = snowAmount * hold + (driftN - .5) * .46;
  return smoothstep(${SHARPTAIL_SNOW.coverLow.toFixed(2)}, ${SHARPTAIL_SNOW.coverHigh.toFixed(2)}, snow)
    * surface * (1.0 - ${SHARPTAIL_SNOW.plantPoke.toFixed(2)} * plant);
}
`;
