import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PRICING_PRICE_EDIT } from '../../../pricing';

/**
 * `assistant.change-set-price-probe`: the calling seller user holds `pricing.price.edit`. One of
 * the change-set rights (seller assistant design section 12), asked of the use-case gate through a
 * probe that reads and writes nothing: `access.denied` means "no". The use case that saves the
 * value checks its key again when the seller saves.
 */
export class ChangeSetPriceProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.change-set-price-probe',
    rule: { kind: 'permissions', allOf: [PRICING_PRICE_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<{ readonly held: true }, never>> {
    void context;
    return Promise.resolve(ok({ held: true }));
  }
}
