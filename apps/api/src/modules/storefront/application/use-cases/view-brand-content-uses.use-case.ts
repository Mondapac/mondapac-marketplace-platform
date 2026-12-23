import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_BRAND_READ } from '../../../catalog';
import {
  brandContentUses,
  type BrandContentUse,
  type BrandReferenceFailure,
} from '../brand-references/brand-references-flow';
import type { BrandReferenceDependencies } from '../storefront-dependencies';

export interface BrandContentUsesInput {
  readonly targetId: string;
  readonly brandIds: readonly string[];
}

/**
 * `storefront.view-brand-content-uses`: the sliders, showcases and brand page menus that name each
 * brand and would name the target after a merge, for the impact box of the brand merge (brands
 * upgrade PR 2.2). The key is catalog's `catalog.brand.read`: the people who see the impact box.
 * Read-only: ids and the names admins gave, nothing of the content itself.
 */
export class ViewBrandContentUses extends UseCase<
  BrandContentUsesInput,
  ReadonlyMap<string, BrandContentUse>,
  BrandReferenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-brand-content-uses',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandReferenceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: BrandContentUsesInput) {
    return brandContentUses(this.deps, context, input.targetId, input.brandIds);
  }
}
