/**
 * Engine-independent sound preferences. The Web Audio module applies these
 * gains to its master, field and music buses; save transfer carries the same
 * fixed key with strict validation. No audio engine or DOM here.
 */
export interface AudioMix { master: number; field: number; music: number }

export const AUDIO_MIX_KEY = 'uplandin.3d.mix.v1';
export const AUDIO_MIX_EVENT = 'uplandin:audio-mix-change';
export const AUDIO_ENABLED_EVENT = 'uplandin:audio-enabled-change';
export const DEFAULT_AUDIO_MIX: Readonly<AudioMix> = Object.freeze({ master: 1, field: 1, music: 1 });

const value = (input: unknown, fallback: number): number =>
  typeof input === 'number' && Number.isFinite(input) ? Math.max(0, Math.min(1, input)) : fallback;

/** Tolerant read for live playback: bad stored fields fall back or clamp. */
export function readAudioMix(raw: string | null): AudioMix {
  let saved: Record<string, unknown> = {};
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed as Record<string, unknown>;
    } catch { /* damaged preference: use defaults */ }
  }
  return {
    master: value(saved.master, DEFAULT_AUDIO_MIX.master),
    field: value(saved.field, DEFAULT_AUDIO_MIX.field),
    music: value(saved.music, DEFAULT_AUDIO_MIX.music),
  };
}

/** Apply a partial edit; missing fields keep their current value, invalid ones fall back. */
export function mergeAudioMix(current: AudioMix, patch: Partial<AudioMix>): AudioMix {
  return {
    master: patch.master === undefined ? current.master : value(patch.master, current.master),
    field: patch.field === undefined ? current.field : value(patch.field, current.field),
    music: patch.music === undefined ? current.music : value(patch.music, current.music),
  };
}

export function serializeAudioMix(mix: AudioMix): string {
  return JSON.stringify({ master: mix.master, field: mix.field, music: mix.music });
}

/**
 * Strict transfer form for exported/imported saves: all three finite 0..1
 * gains must be present. Unknown keys are stripped; damaged or partial mix
 * data is omitted instead of overwriting a device's preferences with guesses.
 */
export function normalizeAudioMixSetting(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const entry = parsed as Record<string, unknown>;
  const unit = (input: unknown): input is number => typeof input === 'number' && Number.isFinite(input) && input >= 0 && input <= 1;
  if (!unit(entry.master) || !unit(entry.field) || !unit(entry.music)) return null;
  return JSON.stringify({ master: entry.master, field: entry.field, music: entry.music });
}
