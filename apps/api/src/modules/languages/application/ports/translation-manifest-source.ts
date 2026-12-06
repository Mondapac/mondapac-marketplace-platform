import type { Manifest } from '@mondapac/translation-kit';

/** The key manifest of the running release (built with the code, ADR-0057 decision 9). */
export interface TranslationManifestSource {
  current(): Manifest;
}

export const TRANSLATION_MANIFEST_SOURCE = Symbol('TRANSLATION_MANIFEST_SOURCE');
