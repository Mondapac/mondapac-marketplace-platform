import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PLATFORM_PRODUCT_EDIT } from '../../contracts/permissions';
import {
  pickBrands,
  type BrandPickDependencies,
  type BrandPickFailure,
  type BrandPickOutput,
} from '../brands/brand-pick';
import type { BrandPickInput } from './own-brand-pick.use-case';

/**
 * `admin-brand.pick` (brands v2 phase 4): the same answer as `own-brand.pick` for the Brand field of the
 * admin platform product form. Rule: the key `catalog.platform-product.edit` and the admin
 * population, as the form that uses it (an editor without `catalog.brand.read` still gets the
 * picker). Active brands only. One read-only unit (ADR-0025).
 */
export class AdminBrandPick extends UseCase<BrandPickInput, BrandPickOutput, BrandPickFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.admin-brand-pick',
    rule: { kind: 'permissions', allOf: [CATALOG_PLATFORM_PRODUCT_EDIT.key] },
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
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    return pickBrands(this.deps, context.market, input);
  }
}
