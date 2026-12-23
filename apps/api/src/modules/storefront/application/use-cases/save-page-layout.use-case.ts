import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_LAYOUT_MANAGE, STOREFRONT_PAGE_READ } from '../../contracts/permissions';
import {
  savePageLayout,
  type PageLayoutDependencies,
  type PageLayoutFailure,
  type PageLayoutView,
} from '../page-layout-flow';

/** `storefront.save-page-layout`: An admin saves a dynamic page's structure as a layout (PR 3.1). */
export class SaveStorefrontPageLayout extends UseCase<
  { readonly page: unknown; readonly body: unknown },
  PageLayoutView,
  PageLayoutFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-page-layout',
    rule: {
      kind: 'permissions',
      allOf: [STOREFRONT_PAGE_LAYOUT_MANAGE.key, STOREFRONT_PAGE_READ.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PageLayoutDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly page: unknown; readonly body: unknown },
  ) {
    return savePageLayout(this.deps, context, input);
  }
}
