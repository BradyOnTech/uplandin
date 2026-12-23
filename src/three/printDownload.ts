/**
 * Shared offline download helper for saved small tailgate prints. The print is
 * already stored on the journal entry as a canonical image data URL; this only
 * validates it again, chooses the matching extension and builds a safe local
 * filename. No network, storage or schema is involved.
 */

const PRINT_MAX_CHARS = 60_000;
const PRINT_DATA_URL = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/;
export type SmallPrintExtension = 'webp' | 'jpg' | 'png';

export interface SmallPrintDownload {
  /** The saved canonical data URL, safe to use as an offline anchor href. */
  href: string;
  /** A safe basename derived from the ground, dog or hunt and the actual format. */
  fileName: string;
  mime: 'image/webp' | 'image/jpeg' | 'image/png';
  extension: SmallPrintExtension;
}

/** A non-empty, path-free lower-case slug; empty when nothing readable remains. */
function safePart(value: string | undefined): string {
  if (typeof value !== 'string') return '';
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
}

function readPrintFormat(value: unknown): { href: string; mime: SmallPrintDownload['mime']; extension: SmallPrintExtension } | null {
  if (typeof value !== 'string' || value.length > PRINT_MAX_CHARS) return null;
  const match = PRINT_DATA_URL.exec(value);
  if (!match) return null;
  const kind = match[1] as 'webp' | 'jpeg' | 'png';
  return {
    href: value,
    mime: `image/${kind}`,
    extension: kind === 'jpeg' ? 'jpg' : kind,
  };
}

/** A valid stored print and its honest save link details, or null when none is safe. */
export function smallPrintDownload(value: unknown, parts: {
  dogName?: string; areaId?: string; huntNumber?: number;
} = {}): SmallPrintDownload | null {
  const format = readPrintFormat(value);
  if (!format) return null;
  const tokens = [
    'uplandin',
    safePart(parts.dogName),
    safePart(parts.areaId),
    Number.isSafeInteger(parts.huntNumber) && (parts.huntNumber as number) >= 0 ? `hunt-${parts.huntNumber}` : '',
  ].filter(Boolean);
  if (tokens.length === 1) tokens.push('tailgate-print');
  return { ...format, fileName: `${tokens.join('-')}.${format.extension}` };
}
