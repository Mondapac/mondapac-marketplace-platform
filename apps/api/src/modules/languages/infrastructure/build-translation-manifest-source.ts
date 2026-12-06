import { MANIFEST } from '@mondapac/translation-kit/manifest';
import type { Manifest } from '@mondapac/translation-kit';
import type { TranslationManifestSource } from '../application/ports/translation-manifest-source';

/**
 * The manifest built with the code (`pnpm --filter @mondapac/translation-kit build` writes it next
 * to the package's compiled files, and `scripts/check-built-manifest.mjs` checks it after a build).
 * An empty manifest is a fault, never "nothing to translate": it would make the sync mark every key
 * Obsolete.
 */
export class BuildTranslationManifestSource implements TranslationManifestSource {
  current(): Manifest {
    if (MANIFEST.keys.length === 0) {
      throw new Error('translation manifest is empty: build @mondapac/translation-kit');
    }
    return MANIFEST;
  }
}
