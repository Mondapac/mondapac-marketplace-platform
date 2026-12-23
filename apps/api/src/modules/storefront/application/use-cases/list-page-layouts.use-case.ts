import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_READ } from '../../contracts/permissions';
import {
  listPageLayouts,
  type PageLayoutDependencies,
  type PageLayoutFailure,
  type PageLayoutView,
} from '../page-layout-flow';

/** `storefront.list-page-layouts`: An admin who may read pages lists the saved page layouts. */
export class ListStorefrontPageLayouts extends UseCase<
  Record<string, never>,
  readonly PageLayoutView[],
  PageLayoutFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-page-layouts',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PageLayoutDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return listPageLayouts(this.deps, context);
  }
}

export type { PageLayoutView };
