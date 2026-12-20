import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import {
  pickBrands,
  type BrandPickDependencies,
  type BrandPickFailure,
  type BrandPickOutput,
} from '../brands/brand-pick';
import { sellerOf } from '../own-reads/own-reads.shared';

export interface BrandPickInput {
  readonly search?: unknown;
  readonly limit?: unknown;
}

/**
 * `own-brand.pick` (brands v2 phase 4): the active brands the Brand field of the seller's product
 * form offers for a typed text (name, slug or alias), best match first, and the brand the text
 * would be linked to when the product is published. Rule: the key `catalog.own-product.edit`, as
 * the form that uses it; allowed while the seller is not yet approved, like the draft it serves.
 * A draft or archived brand is offered to nobody, so a seller never learns another seller's
 * proposal. One read-only unit (ADR-0025).
 */
export class OwnBrandPick extends UseCase<BrandPickInput, BrandPickOutput, BrandPickFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-brand-pick',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandPickDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandPickInput,
  ): Promise<Result<BrandPickOutput, BrandPickFailure>> {
    if (sellerOf(context) === null) return err({ code: 'access.denied' });
    return pickBrands(this.deps, context.market, input);
  }
}
