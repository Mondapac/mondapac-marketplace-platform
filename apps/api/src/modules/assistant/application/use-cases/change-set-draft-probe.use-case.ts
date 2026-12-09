import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../../catalog';

/**
 * `assistant.change-set-draft-probe`: the calling seller user holds `catalog.own-product.edit` (a new draft Offer). One of
 * the change-set rights (seller assistant design section 12), asked of the use-case gate through a
 * probe that reads and writes nothing: `access.denied` means "no". The use case that saves the
 * value checks its key again when the seller saves.
 */
export class ChangeSetDraftProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.change-set-draft-probe',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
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
