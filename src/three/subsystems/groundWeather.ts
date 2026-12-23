import type { Condition } from '../../game/conditions';
import type { Ctx, Subsystem } from '../engine';
import { AUTHORED_WIND, weatherLook, weatherSpec } from '../fieldConditions';
import { fieldTimeOfDay, type TimeOfDay, type TodSpec } from '../palette';
import { VegetationWind } from './vegetationWind';

/** Match the sky's weather presentation easing (sky.ts). */
const WIND_PRESENTATION_SECONDS = 3;

interface WeatherHunt {
  condition?(): Condition;
  huntState?(): { condition?: Condition; wind?: number; windStrength?: string } | undefined;
}

export type GroundWeatherWrite = (spec: TodSpec, overcast: number, tod: TimeOfDay) => void;

/** A deck is continuous: old cumulus dapple stays gated by the same
 * clear-sky fraction the sky's cloud-shadow field uses. */
export function groundCloudShade(spec: TodSpec, overcast: number): number {
  const sunGate = Math.max(0, Math.min(1, (spec.sunElevation - 15) / 20));
  return spec.cloudAmount * sunGate * (1 - overcast);
}

/**
 * Keeps the legacy ground, dapple and grass materials on the shared day:
 * the same `weatherSpec(fieldTimeOfDay(...), condition, wind)` the sky and
 * field use. The hunt is read lazily because terrain initializes before
 * hunt3d, and wind presentation eases over the same interval as the sky's
 * cloud cover. Steady frames do no weather-spec work or allocations.
 */
export class GroundWeather {
  private readonly wind = new VegetationWind();
  private hunt?: WeatherHunt;
  private bindMisses = 0;
  private windReady = false;
  private seeded = false;
  private areaId = '';
  private condition: Condition = 'mild';
  private windLevel = AUTHORED_WIND;
  private lastTime = Number.NaN;
  private appliedTod?: TimeOfDay;
  private appliedCondition?: Condition;
  private appliedWind = Number.NaN;

  /** Initial clear-day dressing before the hunt is live. */
  start(areaId: string, tod: TimeOfDay, write: GroundWeatherWrite): void {
    this.areaId = areaId;
    this.apply(tod, write);
  }

  /** Re-key on a `tod` event with the current live condition and wind. */
  setTod(ctx: Ctx, tod: TimeOfDay, write: GroundWeatherWrite): void {
    this.refresh(ctx, tod, 0, write);
  }

  update(ctx: Ctx, tod: TimeOfDay, dt: number, write: GroundWeatherWrite): void {
    this.refresh(ctx, tod, dt, write);
  }

  private refresh(ctx: Ctx, tod: TimeOfDay, dt: number, write: GroundWeatherWrite): void {
    // Terrain initializes before hunt3d, so bind after the first live frame.
    // A standalone fixture with no hunt is probed only a few times rather
    // than throwing/failing a lookup every frame.
    if (!this.hunt && this.bindMisses < 4) {
      if (!this.bind(ctx)) this.bindMisses++;
    }
    if (this.hunt) {
      this.condition = this.readCondition();
      if (this.windReady) {
        try {
          this.wind.update();
        } catch {
          // A fixture without a complete live wind keeps the authored level.
          this.windReady = false;
        }
      }
    }
    const targetWind = this.windReady ? this.wind.strength.value : AUTHORED_WIND;
    const fallbackDt = Number.isFinite(this.lastTime) ? Math.max(0, Math.min(.25, ctx.time - this.lastTime)) : 0;
    const stepDt = dt > 0 ? dt : fallbackDt;
    this.lastTime = ctx.time;
    if (!this.seeded) {
      // First live frame matches the sky's launch snapshot (no ease from the
      // authored default); later fronts ease instead of snapping.
      this.seeded = true;
      this.windLevel = targetWind;
    } else if (this.windLevel !== targetWind && stepDt > 0) {
      const delta = targetWind - this.windLevel, step = stepDt / WIND_PRESENTATION_SECONDS;
      this.windLevel = Math.abs(delta) <= step ? targetWind : this.windLevel + Math.sign(delta) * step;
    }
    if (tod !== this.appliedTod || this.condition !== this.appliedCondition || this.windLevel !== this.appliedWind) {
      this.apply(tod, write);
    }
  }

  private bind(ctx: Ctx): boolean {
    let hunt: WeatherHunt | undefined;
    try {
      hunt = ctx.get<Subsystem>('hunt3d') as unknown as WeatherHunt;
    } catch {
      return false;
    }
    if (!hunt) return false;
    let state: ReturnType<NonNullable<WeatherHunt['huntState']>> = undefined;
    if (typeof hunt.huntState === 'function') {
      try {
        state = hunt.huntState();
      } catch {
        return false;
      }
      if (!state || typeof state !== 'object') return false;
    } else if (typeof hunt.condition !== 'function') return false;
    this.hunt = hunt;
    if (state && Number.isFinite(state.wind) && typeof state.windStrength === 'string') {
      try {
        this.wind.connect(ctx);
        this.windReady = true;
      } catch {
        this.windReady = false;
      }
    }
    return true;
  }

  private readCondition(): Condition {
    const hunt = this.hunt;
    if (!hunt) return this.condition;
    try {
      const live = typeof hunt.condition === 'function' ? hunt.condition() : hunt.huntState?.()?.condition;
      if (live) return live;
    } catch {
      // Keep the last canonical day if a review fixture detaches the state.
    }
    return this.condition;
  }

  private apply(tod: TimeOfDay, write: GroundWeatherWrite): void {
    const spec = weatherSpec(fieldTimeOfDay(this.areaId, tod), this.condition, this.windLevel);
    write(spec, weatherLook(this.condition).overcast, tod);
    this.appliedTod = tod;
    this.appliedCondition = this.condition;
    this.appliedWind = this.windLevel;
  }
}
