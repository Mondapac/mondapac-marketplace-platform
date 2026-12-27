import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AcceptSellerDocumentsFailure } from '../../../legal';
import { sellerActorOf } from '../draft/draft-support';
import type { SellerTermsRecords, TermsRequestRepository } from '../ports/terms-requests';

export interface AcceptOwnTermsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly termsRecords: Pick<SellerTermsRecords, 'acceptSellerTerms'>;
  readonly termsRequests: Pick<TermsRequestRepository, 'acceptedUpTo'>;
  readonly clock: Clock;
}

export type AcceptOwnTermsFailure =
  AcceptSellerDocumentsFailure | { readonly code: 'sellers.unavailable' };

/**
 * `sellers.accept-own-terms` (lawyer's answer 10): the owner accepts the version of the Seller terms on
 * show, for the acting seller. `legal` checks its own owner-only key, compares the version with the
 * published one and keeps the record. Then the request here ends, and buyers can buy again at once. When
 * only that second step fails the acceptance stands, and the job ends the request at its next run.
 */
export class AcceptOwnTerms extends UseCase<
  { readonly versionNo: unknown },
  { readonly versionNo: number; readonly acceptedAt: Temporal.Instant },
  AcceptOwnTermsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.accept-own-terms',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('AcceptOwnTerms');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AcceptOwnTermsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { versionNo }: { readonly versionNo: unknown },
  ): Promise<
    Result<
      { readonly versionNo: number; readonly acceptedAt: Temporal.Instant },
      AcceptOwnTermsFailure
    >
  > {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { market } = context;
    const { termsRecords, termsRequests, unitOfWork, clock } = this.deps;
    try {
      const accepted = await termsRecords.acceptSellerTerms(context, { sellerTerms: versionNo });
      if (!accepted.ok) {
        return accepted.error.code === 'validation.failed'
          ? err({ ...accepted.error, fields: [{ path: 'versionNo', code: 'invalid' }] })
          : accepted;
      }
      const { versionNo: acceptedNo, acceptedAt } = accepted.value;
      const now = clock.now();
      const ended = await unitOfWork.run<void, never>(market, async () =>
        ok(await termsRequests.acceptedUpTo(market, owner.sellerId, acceptedNo, now)),
      );
      if (!ended.ok) throw new Error('accept-own-terms: the unit failed');
      return ok({ versionNo: acceptedNo, acceptedAt });
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.accept-own-terms.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}
