import { createHash } from 'node:crypto';

/**
 * The fingerprint of an English text: the first 12 hex digits of its SHA-256 (UTF-8). A translation
 * remembers the fingerprint of the English it was written against; when the English changes the
 * fingerprint changes and the translation is marked Changed. The translator file carries the same
 * value in its last column (language module design 6.1).
 */
export function fingerprintOf(english: string): string {
  return createHash('sha256').update(english, 'utf8').digest('hex').slice(0, 12);
}
