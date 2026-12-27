import type { CallContext } from '@mondapac/shared-kernel';
import type { ReadBuyerTermsChange } from '../application/use-cases/buyer-terms-change.use-case';
import type { RecordBuyerTerms } from '../application/use-cases/record-buyer-terms.use-case';
import type { BuyerTermsAgreement, BuyerTermsFacade } from '../contracts/buyer-terms.facade';

/** Passes the caller's `CallContext` unchanged to each use case, so the gate runs. */
export class BuyerTermsFacadeImplementation implements BuyerTermsFacade {
  constructor(
    private readonly recordTerms: RecordBuyerTerms,
    private readonly readChange: ReadBuyerTermsChange,
  ) {}

  recordBuyerTerms(context: CallContext, agreement: BuyerTermsAgreement) {
    return this.recordTerms.execute(context, agreement);
  }

  buyerTermsChange(context: CallContext) {
    return this.readChange.execute(context, {});
  }
}
