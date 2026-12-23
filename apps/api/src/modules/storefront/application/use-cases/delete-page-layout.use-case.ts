import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_LAYOUT_MANAGE } from '../../contracts/permissions';
import {
  deletePageLayout,
  type PageLayoutDependencies,
  type PageLayoutFailure,
} from '../page-layout-flow';

/** `storefront.delete-page-layout`: An admin deletes a saved page layout. */
export class DeleteStorefrontPageLayout extends UseCase<
  { readonly id: unknown },
  null,
  PageLayoutFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.delete-page-layout',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_LAYOUT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PageLayoutDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly id: unknown }) {
    return deletePageLayout(this.deps, context, input.id);
  }
}
