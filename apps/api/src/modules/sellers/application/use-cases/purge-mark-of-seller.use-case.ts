import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { isPurged, type ErasePurgedSellerInput } from './erase-purged-seller-access.use-case';
import type { SellerWasPurgedDependencies } from './seller-was-purged.use-case';

/**
 * The lasting mark of `sellers.seller-was-purged`, for identity's admin use cases (an invitation, one more
 * application), which check their own key first. A rule names keys as "all of", and theirs differ, so the rule is
 * `anonymous`: yes or no for one seller id, in no contract of `sellers` and behind no route. Only
 * `SellerPurgeMarkBindingModule` hands it on.
 */
export class PurgeMarkOfSeller extends UseCase<ErasePurgedSellerInput, boolean, never> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.purge-mark-of-seller',
    rule: { kind: 'anonymous' },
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
