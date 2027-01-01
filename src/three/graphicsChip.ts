/**
 * Which chip the browser draws with, and what that means for the field.
 *
 * Many laptops carry two: a small one built into the processor, and a proper
 * graphics card. Windows picks between them for each program, and often hands
 * a browser the small one. High drawn there runs at about twenty-five frames
 * a second at 1080p (Intel UHD, thirteenth generation), and Lightweight at
 * sixty, so "Match this device" looks before it chooses, and Settings says
 * how to bring the card in.
 */
import type { Quality } from './engine';
import { usesTouchControls } from './inputMode';

/** `software` is no chip at all: the processor paints every pixel. */
export type GraphicsChip = 'built-in' | 'software' | 'capable' | 'unknown';

/** Read a chip from the name the browser gives it. Anything unrecognised is
 * given the benefit of the doubt: High eases itself where it must. */
export function chipFor(name: string): GraphicsChip {
  if (!name.trim()) return 'unknown';
  if (/swiftshader|llvmpipe|softpipe|basic render/i.test(name)) return 'software';
  // Intel's Arc is quick enough whether it is built in or not.
  if (/intel/i.test(name)) return /\barc\b/i.test(name) ? 'capable' : 'built-in';
  // AMD numbers its cards. Its older built-in chips are only "Graphics", or
  // a Vega of eleven units or fewer (the cards were 56 and 64).
  if (/radeon(\(tm\))? graphics|vega (?:[3-9]|1[01])\b/i.test(name)) return 'built-in';
  return 'capable';
}

let found: GraphicsChip | null = null;
/** Ask once, through a small drawing context that is let go straight away. */
export function graphicsChip(): GraphicsChip {
  if (found) return found;
  if (typeof document === 'undefined') return 'unknown';
  try {
    const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
    if (!gl) return found = 'unknown';
    const named = gl.getExtension('WEBGL_debug_renderer_info');
    found = chipFor(String(gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { found = 'unknown'; }
  return found;
}

export const isWeakChip = (chip: GraphicsChip): boolean => chip === 'built-in' || chip === 'software';

/** A phone, by its glass: it is touched, and its short side is a hand wide.
 * High is never drawn on one. It was once a choice there, and an iPhone 15
 * that had it saved ran Chukar Ridge at fourteen frames a second, then eight
 * once it was hot: two million triangles and the desktop's screen effects. */
export function isPhone(): boolean {
  return typeof screen !== 'undefined' && typeof matchMedia !== 'undefined'
    && matchMedia('(any-pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
}

/** The tier "Match this device" stands for here. */
export function matchedQuality(): Quality {
  return isPhone() || usesTouchControls() || isWeakChip(graphicsChip()) ? 'lite' : 'high';
}

/** What a player could do about the chip, or null when there is nothing. */
export function graphicsAdvice(chip: GraphicsChip = graphicsChip(), agent = typeof navigator === 'undefined' ? '' : navigator.userAgent): string | null {
  if (/android|iphone|ipad|mobile/i.test(agent)) return null;
  if (chip === 'software') return 'Your browser is drawing without a graphics chip, which is slow. Turn on graphics acceleration in the browser’s settings, then restart it.';
  // Only Windows leaves this choice to the player.
  if (chip === 'built-in' && /windows/i.test(agent)) return 'Your browser is using this computer’s built-in graphics. If it also has a graphics card, High will run well on that: in Windows Settings, open System, Display, Graphics, set your browser to High performance, then restart the browser.';
  return null;
}
