import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CertificationFacade } from '../../certification';
import type {
  ShowcaseClaimTerms,
  ShowcaseClaimTermsUnavailable,
} from '../application/ports/showcase-claim-terms';

const UNAVAILABLE = err({ code: 'claim-text.check-unavailable' } as const);
/** Showcase texts are written in the site's base language; the matcher applies every locale. */
const TEXT_LOCALE = 'en';

/**
 * {@link ShowcaseClaimTerms} over `certification.matchClaimTerms`. Any refusal, fault or answer of
 * the wrong shape is unavailable, never "no claim", so a publish is refused (fail closed). Only
 * whether a text matched is kept; nothing of the vocabulary is copied.
 */
export class CertificationShowcaseClaimTerms implements ShowcaseClaimTerms {
  readonly #logger = new Logger('CertificationShowcaseClaimTerms');

  constructor(private readonly certification: CertificationFacade) {}

  async find(
    context: CallContext,
    texts: readonly string[],
  ): Promise<Result<readonly boolean[], ShowcaseClaimTermsUnavailable>> {
    if (texts.length === 0) return ok([]);
    let answer: Awaited<ReturnType<CertificationFacade['matchClaimTerms']>>;
    try {
      answer = await this.certification.matchClaimTerms(
        context,
        texts.map((text) => ({ locale: TEXT_LOCALE, text })),
      );
    } catch (error) {
      this.#logger.warn({
        msg: 'storefront.showcase-claims.certification-failed',
        reason: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return UNAVAILABLE;
    }
    if (!answer.ok || !Array.isArray(answer.value) || answer.value.length !== texts.length) {
      this.#logger.warn({
        msg: 'storefront.showcase-claims.certification-refused',
        code: answer.ok ? 'malformed' : answer.error.code,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return UNAVAILABLE;
    }
    const found: boolean[] = [];
    for (const matches of answer.value as unknown[]) {
      if (!Array.isArray(matches)) return UNAVAILABLE;
      found.push(matches.length > 0);
    }
    return ok(found);
  }
}
