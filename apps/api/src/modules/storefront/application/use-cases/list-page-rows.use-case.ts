import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_READ } from '../../contracts/permissions';
import { listPageRows } from '../page-list-flow';
import type { PageListFailure, PageListPage } from '../page-list-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

export type { PageListPage };

/** `storefront.list-page-rows`: An admin lists the pages of the Market as a super list: one view, search, filters, sort and page of them (the list query contract). */
export class ListStorefrontPageRows extends UseCase<
  { readonly query?: unknown },
  PageListPage,
  PageListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-page-rows',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return listPageRows(this.deps, context, input);
  }
}
