import type { ImageFormat } from './image-pipeline';

/** The content type the server sets for each format it writes. */
export const IMAGE_CONTENT_TYPE = {
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
} as const satisfies Record<ImageFormat, string>;

export type ImageContentType = (typeof IMAGE_CONTENT_TYPE)[ImageFormat];

/**
 * The end of an object key for a format: none for JPEG (so every key written before the other
 * formats existed stays valid), `-webp` or `-avif` otherwise (an object key has no dot).
 */
export function formatKeySuffix(format: ImageFormat): '' | '-webp' | '-avif' {
  return format === 'jpeg' ? '' : format === 'webp' ? '-webp' : '-avif';
}

/**
 * Splits the `size` segment of a public picture route: `large` is the JPEG, `large.webp` and
 * `large.avif` are those formats. Anything else after a dot is not a variant (null).
 */
export function splitImageVariant(raw: string): { name: string; format: ImageFormat } | null {
  const dot = raw.indexOf('.');
  if (dot === -1) return { name: raw, format: 'jpeg' };
  const format = raw.slice(dot + 1);
  if (format !== 'webp' && format !== 'avif') return null;
  return { name: raw.slice(0, dot), format };
}
