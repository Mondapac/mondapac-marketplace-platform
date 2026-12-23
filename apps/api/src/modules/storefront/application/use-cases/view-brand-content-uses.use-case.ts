import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_BRAND_READ } from '../../../catalog';
import {
  brandContentUses,
  type BrandContentUse,
  type BrandReferenceFailure,
} from '../brand-references/brand-references-flow';
import type { BrandReferenceDependencies } from '../storefront-dependencies';

/** Whether the caller holds a key, asked of the gate through a use case that does nothing else. */
interface ReadProbe {
  execute(
    context: CallContext,
    input: Record<string, never>,
  ): Promise<Result<unknown, { readonly code: string }>>;
}

export interface BrandContentReadProbes {
  readonly sliders: ReadProbe;
  readonly showcases: ReadProbe;
}

export interface BrandContentUsesInput {
  readonly targetId: string;
  readonly brandIds: readonly string[];
}

/**
 * `storefront.view-brand-content-uses`: the sliders, showcases and brand page menus that name each
 * brand and would name the target after a merge, for the impact box of the brand merge (brands
 * upgrade PR 2.2). The key is catalog's `catalog.brand.read`: the people who see the impact box.
 * A slider is named only to a caller who holds `storefront.slide.read`, a showcase only with
 * `storefront.showcase.read`; for anyone else the name is null, so the box can only count them.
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
    private readonly deps: Pick<
      BrandReferenceDependencies,
      'unitOfWork' | 'sliders' | 'showcases' | 'menuSettings'
    >,
    private readonly probes: BrandContentReadProbes,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: BrandContentUsesInput) {
    const [sliders, showcases] = await Promise.all([
      this.probes.sliders.execute(context, {}),
      this.probes.showcases.execute(context, {}),
    ]);
    return brandContentUses(this.deps, context, input.targetId, input.brandIds, {
      sliders: sliders.ok,
      showcases: showcases.ok,
    });
  }
}
