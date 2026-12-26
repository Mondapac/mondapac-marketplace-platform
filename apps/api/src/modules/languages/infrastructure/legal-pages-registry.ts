import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type {
  LegalPageEnglishRegistry,
  LegalPageEnglishSource,
} from '../../../platform/languages/legal-page-english';
import type {
  LegalPageEnglish,
  LegalPagesNow,
  LegalPagesReader,
} from '../application/ports/legal-pages';
import { LEGAL_PAGES, type LegalPage } from '../domain/publish-gate';

/**
 * The owner of the legal pages (storefront, through legal's registry), bound at start by
 * `LanguagesGateBindingModule`. Unbound or failing, the answer is null (unknown).
 */
export class LegalPagesRegistry implements LegalPageEnglishRegistry, LegalPagesReader {
  readonly #logger = new Logger('LegalPagesRegistry');
  #source: LegalPageEnglishSource | null = null;

  bind(source: LegalPageEnglishSource): void {
    this.#source = source;
  }

  async read(context: CallContext): Promise<LegalPagesNow | null> {
    if (this.#source === null) return null;
    try {
      const out = {} as Record<LegalPage, LegalPageEnglish | null>;
      for (const page of LEGAL_PAGES)
        out[page] = await this.#source.publishedVersion(context, page);
      return out;
    } catch {
      this.#logger.warn({
        msg: 'languages.legal-pages-unavailable',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return null;
    }
  }
}
