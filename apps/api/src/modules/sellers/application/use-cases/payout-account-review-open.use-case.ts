import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellersValidationFailed } from '../../contracts/sellers.facade';
import { reviewMayHold } from '../../domain/payout-account-case';
import type {
  PayoutAccountCaseRepository,
  PayoutAccountFactsReader,
  PayoutAccountPolicy,
} from '../ports/payout-account-cases';

export interface PayoutAccountReviewOpenDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly payoutAccountCases: Pick<PayoutAccountCaseRepository, 'openOf'>;
  readonly payoutAccountPolicy: PayoutAccountPolicy;
  readonly payoutAccountFacts: PayoutAccountFactsReader;
  readonly clock: Clock;
}

export type PayoutAccountReviewOpenFailure =
  | { readonly code: 'access.denied' }
  | SellersValidationFailed
  | { readonly code: 'sellers.unavailable' };

/**
 * `sellers.payout-account-review-open` (lawyer's answer 8): whether this case is in review now and may
 * hold the seller's payouts. An event about a review can come late: by then the account may be ready,
 * the rule switched off, or the day come from which the Seller terms promise to pay. Rule `system`.
 */
export class PayoutAccountReviewOpen extends UseCase<
  { readonly sellerId: string; readonly caseId: string },
  boolean,
  PayoutAccountReviewOpenFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.payout-account-review-open',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('PayoutAccountReviewOpen');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutAccountReviewOpenDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly sellerId: string; readonly caseId: string },
  ): Promise<Result<boolean, PayoutAccountReviewOpenFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const parsed = parseId<'Seller'>(input.sellerId);
    if (!parsed.ok)
      return err({ code: 'validation.failed', fields: [{ path: 'sellerId', code: 'invalid' }] });
    const sellerId = parsed.value;
    const { market } = context;
    try {
      const { whenMissing } = await this.deps.payoutAccountPolicy.rule(context);
      if (whenMissing !== 'stop-sales') return ok(false);
      const read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.payoutAccountCases.openOf(market, [sellerId])),
        { readOnly: true },
      );
      if (!read.ok) throw new Error('the payout account case could not be read');
      const open = read.value.get(sellerId);
      if (open?.id !== input.caseId || !open.stops || open.reviewNoticeAt === null) {
        return ok(false);
      }
      const facts = (await this.deps.payoutAccountFacts.factsOf(context, [sellerId])).get(sellerId);
      if (facts === undefined) throw new Error('the payout account is not read');
      return ok(
        facts.standing === 'missing' &&
          facts.firstPaidAt !== null &&
          reviewMayHold(facts.firstPaidAt, open.timeZone, this.deps.clock.now()),
      );
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.payout-account-review-open.failed',
        error: error instanceof Error ? error.name : 'unknown',
        sellerId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}
