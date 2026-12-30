import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { CertificationFacade } from '../../certification';
import type { NameClaimCheck } from '../application/ports/name-claim-check';

/** The match ignores the language of a text; the facade asks for one ("und": not known). */
const UNKNOWN_LANGUAGE = 'und';

/**
 * {@link NameClaimCheck} over `certification`'s facade. A refusal, a fault or an answer of another
 * shape is `null`, never "no claim". Neither the name nor the matched term is logged.
 */
export class FacadeNameClaimCheck implements NameClaimCheck {
  readonly #logger = new Logger('FacadeNameClaimCheck');

  constructor(private readonly certification: Pick<CertificationFacade, 'matchClaimTerms'>) {}

  async holdsClaim(context: CallContext, name: string): Promise<boolean | null> {
    let reason: string;
    try {
      const answer = await this.certification.matchClaimTerms(context, [
        { locale: UNKNOWN_LANGUAGE, text: name },
      ]);
      if (answer.ok) {
        const matches: unknown = answer.value;
        if (Array.isArray(matches) && matches.length === 1 && Array.isArray(matches[0])) {
          return matches[0].length > 0;
        }
        reason = 'malformed';
      } else {
        reason = answer.error.code;
      }
    } catch (error) {
      reason = error instanceof Error ? error.name : 'unknown';
    }
    this.#logger.warn({
      msg: 'promotions.name-claim-check.unavailable',
      reason,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
}
