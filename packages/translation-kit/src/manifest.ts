import { fingerprintOf } from './fingerprint';

/** Where a text is shown: the buyer site, or a buyer email. */
export const TRANSLATION_KINDS = ['site', 'email'] as const;
export type TranslationKind = (typeof TRANSLATION_KINDS)[number];

/** One translatable text of the code: its key, its English and the English's fingerprint. */
export interface ManifestKey {
  readonly key: string;
  readonly kind: TranslationKind;
  readonly english: string;
  readonly fingerprint: string;
}

/**
 * The build-time key manifest (ADR-0057 decision 9): every translatable key of the release with
 * its English. `release` orders releases (the commit time in seconds); `hash` identifies the
 * content. Key sync only moves forward to a release newer than the one recorded.
 */
export interface Manifest {
  readonly release: number;
  readonly hash: string;
  readonly keys: readonly ManifestKey[];
}

/** Flattens nested messages into dotted keys; a non-string leaf is a fault of the source file. */
export function flattenMessages(tree: unknown, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: unknown, path: string): void => {
    if (typeof node === 'string') {
      out.set(path, node);
      return;
    }
    if (typeof node !== 'object' || node === null || Array.isArray(node)) {
      throw new Error(`translation source: ${path || '(root)'} is not a text or an object`);
    }
    for (const [name, child] of Object.entries(node)) {
      walk(child, path === '' ? name : `${path}.${name}`);
    }
  };
  walk(tree, prefix);
  return out;
}

export interface ManifestSources {
  /** Nested messages of the buyer site (`apps/web/messages/en.json`). */
  readonly site: unknown;
  /** Flat identity mail texts (`config/locales/en/identity.json`), customer and shared ones kept. */
  readonly identityMail: Readonly<Record<string, string>>;
  /** Buyer-facing order and cart mail templates: key `notifications.<id>.subject|body`. */
  readonly notifications: ReadonlyMap<string, string>;
  readonly release: number;
}

/** A text of the identity mail catalogue that a buyer may receive (not a seller's, an admin's or an agent's). */
export function isBuyerIdentityMailKey(key: string): boolean {
  if (!key.startsWith('identity.mail.')) return false;
  if (/\.(seller|admin|agent)(\.|$)/u.test(key)) return false;
  return /\.customer(\.|$)/u.test(key) || key.startsWith('identity.mail.common.');
}

/** Keys are 1 to 200 characters of letters, digits, dots, dashes and underscores. */
export const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u;

export function buildManifest(sources: ManifestSources): Manifest {
  const entries: ManifestKey[] = [];
  const seen = new Set<string>();
  const add = (key: string, kind: TranslationKind, english: string): void => {
    if (!KEY_PATTERN.test(key)) throw new Error(`translation source: key ${key} is not allowed`);
    if (seen.has(key)) throw new Error(`translation source: key ${key} appears twice`);
    seen.add(key);
    entries.push({ key, kind, english, fingerprint: fingerprintOf(english) });
  };
  for (const [key, english] of flattenMessages(sources.site)) add(key, 'site', english);
  for (const [key, english] of Object.entries(sources.identityMail)) {
    if (isBuyerIdentityMailKey(key)) add(key, 'email', english);
  }
  for (const [key, english] of sources.notifications) add(key, 'email', english);
  entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const hash = fingerprintOf(entries.map((e) => `${e.key}\u0000${e.fingerprint}`).join('\n'));
  return { release: sources.release, hash, keys: entries };
}

/** The area a key belongs to, as the Translations list groups it: its first segment. */
export function areaOf(key: string): string {
  if (key.startsWith('identity.mail.') || key.startsWith('notifications.')) return 'emails';
  const dot = key.indexOf('.');
  return dot === -1 ? key : key.slice(0, dot);
}
