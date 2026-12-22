import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_READ } from '../../contracts/permissions';
import { listShowcases } from '../showcase-list-flow';
import type { ShowcaseListFailure, ShowcaseListPage } from '../showcase-list-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.list-showcases`: An admin lists the showcase library: one view, search, filters, sort and page of it. */
export class ListStorefrontShowcases extends UseCase<
  { readonly query?: unknown },
  ShowcaseListPage,
  ShowcaseListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-showcases',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return listShowcases(this.deps, context, input);
  }
}

export type { ShowcaseListPage, ShowcaseListRowView } from '../showcase-list-flow';
