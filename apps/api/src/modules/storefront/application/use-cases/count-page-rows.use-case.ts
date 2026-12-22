import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_READ } from '../../contracts/permissions';
import { countPageRows } from '../page-list-flow';
import type { PageCounts, PageListFailure } from '../page-list-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

export type { PageCounts };

/** `storefront.count-page-rows`: An admin counts how many pages each view of the list holds (the tabs' counts). */
export class CountStorefrontPageRows extends UseCase<
  { readonly query?: unknown },
  PageCounts,
  PageListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.count-page-rows',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return countPageRows(this.deps, context, input);
  }
}
