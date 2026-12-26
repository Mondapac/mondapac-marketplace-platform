import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AbandonedApplicationStore } from '../ports/abandoned-applications';
import { isPurged, type ErasePurgedSellerInput } from './erase-purged-seller-access.use-case';

export interface SellerWasPurgedDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly abandoned: AbandonedApplicationStore;
}

/** Behind `SELLER_PURGE_MARK` (seller sign-up PR 0.6b), rule `system`: reads the lasting mark. */
export class SellerWasPurged extends UseCase<ErasePurgedSellerInput, boolean, never> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.seller-was-purged',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerWasPurgedDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerId }: ErasePurgedSellerInput,
  ): Promise<Result<boolean, never>> {
    return ok(await isPurged(this.deps, context, sellerId));
  }
}
