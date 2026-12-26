import type { Manifest } from '@mondapac/translation-kit';

/** The key manifest of the running release (built with the code, ADR-0057 decision 9). */
export interface TranslationManifestSource {
  current(): Manifest;
  /** The texts that this release or an earlier one cut into several; absent: none. */
  moves?(): readonly KeyMove[];
}

/** One old key of the code whose text now stands under several keys. */
export interface KeyMove {
  readonly from: string;
  /** The English that `split` knows: a catalogue that holds other English is not carried over. */
  readonly fingerprint: string;
  readonly into: readonly string[];
  /** A translation cut into the new keys; null when it is not built like the English. */
  readonly split: (text: string) => ReadonlyMap<string, string> | null;
}

export const TRANSLATION_MANIFEST_SOURCE = Symbol('TRANSLATION_MANIFEST_SOURCE');
