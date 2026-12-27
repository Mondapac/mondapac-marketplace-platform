import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type {
  LegalPageVersionHistory,
  LegalPageVersionsRegistry,
} from '../contracts/legal-page-versions';

/** Holds the one source of the published legal pages; a read fails while it has none. */
export class PageVersionsRegistry implements LegalPageVersionsRegistry {
  #source: LegalPageVersionHistory | null = null;

  register(source: LegalPageVersionHistory): void {
    if (this.#source !== null) throw new Error('legal: the page versions already have a source');
    this.#source = source;
  }

  async publishedVersion(context: CallContext, pageKey: string) {
    return this.#bound().publishedVersion(context, pageKey);
  }

  async versionReadAt(context: CallContext, pageKey: string, at: Temporal.Instant) {
    return this.#bound().versionReadAt(context, pageKey, at);
  }

  #bound(): LegalPageVersionHistory {
    if (this.#source === null) throw new Error('legal: the page versions have no source');
    return this.#source;
  }
}
