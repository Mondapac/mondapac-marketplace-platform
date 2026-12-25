import type { CallContext } from '@mondapac/shared-kernel';
import type {
  LegalPageVersions,
  LegalPageVersionsRegistry,
} from '../contracts/legal-page-versions';

/** Holds the one source of the published legal pages; a read fails while it has none. */
export class PageVersionsRegistry implements LegalPageVersionsRegistry {
  #source: LegalPageVersions | null = null;

  register(source: LegalPageVersions): void {
    if (this.#source !== null) throw new Error('legal: the page versions already have a source');
    this.#source = source;
  }

  async publishedVersion(context: CallContext, pageKey: string) {
    if (this.#source === null) throw new Error('legal: the page versions have no source');
    return this.#source.publishedVersion(context, pageKey);
  }
}
