import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_EDIT } from '../../contracts/permissions';
import { type PageDetailView, type PageFailure, setLayout } from '../page-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.set-page-layout`: An admin stores the sections and columns of a page's draft (page editor PR 2.1). */
export class SetStorefrontPageLayout extends UseCase<
  Parameters<typeof setLayout>[2],
  PageDetailView,
  PageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.set-page-layout',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Parameters<typeof setLayout>[2]) {
    return setLayout(this.deps, context, input);
  }
}
