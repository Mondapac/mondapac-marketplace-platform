import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerAcceptanceFacade } from '../../../legal';
import type { AbandonedApplicationStore } from '../ports/abandoned-applications';
import {
  isPurged,
  type ErasePurgedSellerInput,
  type ErasePurgedSellerOutput,
} from './erase-purged-seller-access.use-case';

export interface ErasePurgedSellerAcceptancesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly abandoned: AbandonedApplicationStore;
  readonly acceptances: Pick<SellerAcceptanceFacade, 'eraseSellerAcceptances'>;
}

/**
 * The handler `sellers.erase-purged-acceptances` (seller sign-up PR 0.6b). Rule `system`, from the
 * subscription on `sellers.seller-file-purged.v1`: `legal` deletes what a purged seller accepted, in
 * its own unit. Only for a seller that carries the lasting mark; `legal` cannot know who was purged.
 * Safe to repeat; a refusal throws, so the delivery is tried again.
 */
export class ErasePurgedSellerAcceptances extends UseCase<
  ErasePurgedSellerInput,
  ErasePurgedSellerOutput,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.erase-purged-seller-acceptances',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('ErasePurgedSellerAcceptances');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ErasePurgedSellerAcceptancesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerId }: ErasePurgedSellerInput,
  ): Promise<Result<ErasePurgedSellerOutput, never>> {
    const purged = await isPurged(this.deps, context, sellerId);
    let count = 0;
    if (purged) {
      const erased = await this.deps.acceptances.eraseSellerAcceptances(context, sellerId);
      if (!erased.ok) {
        throw new Error(`legal.eraseSellerAcceptances refused: ${erased.error.code}`);
      }
      count = erased.value.erased;
    }
    const code = purged ? 'erased' : 'not-purged';
    this.#logger[purged ? 'log' : 'error']({
      msg: `sellers.purged-acceptances.${code}`,
      sellerId,
      count,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ code });
  }
}
