import type { Engine } from './engine';

/**
 * A line of numbers in the corner, for finding out why a field runs slowly on
 * a device nobody here can hold: a screenshot of it says how many pictures a
 * second are being drawn, whether the time goes on the game or on drawing,
 * and how sharp the picture is. Off unless asked for in Settings; nothing is
 * sent anywhere.
 */
const KEY = 'uplandin.3d.frame-readout.v1';

export function frameReadoutOn(): boolean {
  try { return localStorage.getItem(KEY) === 'on'; } catch { return false; }
}

export interface FrameTotals { frames: number; skipped: number; gameMs: number; drawMs: number; worstMs: number }

/** The readout's words, from what was counted over `seconds`. */
export function frameReadoutText(totals: FrameTotals, seconds: number, picture: { width: number; height: number; scale: number; calls: number; triangles: number }): string {
  const each = Math.max(1, totals.frames);
  return `${Math.round(totals.frames / seconds)} fps · slowest ${Math.round(totals.worstMs)} ms · held ${totals.skipped}\n`
    + `game ${(totals.gameMs / each).toFixed(1)} ms · draw ${(totals.drawMs / each).toFixed(1)} ms\n`
    + `${picture.width}×${picture.height} (${Math.round(picture.scale * 100)}%) · ${picture.calls} draws · ${Math.round(picture.triangles / 1000)}k`;
}

export class FrameReadout {
  private root: HTMLElement | null = null;
  private timer = 0;
  private since = 0;

  constructor(private readonly engine: Pick<Engine, 'frameTotals' | 'picture3d'>) { if (frameReadoutOn()) this.show(); }

  set(on: boolean): void {
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* Preference only. */ }
    if (on) this.show(); else this.dispose();
  }

  private show(): void {
    if (this.root) return;
    this.root = document.createElement('div');
    this.root.id = 'frame-readout'; this.root.setAttribute('aria-hidden', 'true');
    document.body.append(this.root);
    this.engine.frameTotals(); this.since = performance.now();
    this.timer = window.setInterval(() => {
      const now = performance.now(), totals = this.engine.frameTotals(), seconds = (now - this.since) / 1000;
      this.since = now;
      if (this.root && totals.frames > 0) this.root.textContent = frameReadoutText(totals, seconds, this.engine.picture3d());
    }, 1000);
  }

  dispose(): void { clearInterval(this.timer); this.root?.remove(); this.root = null; }
}
