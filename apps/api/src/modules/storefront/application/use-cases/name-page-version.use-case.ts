import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_EDIT } from '../../contracts/permissions';
import { type PageDetailView, type PageFailure, nameVersion } from '../page-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.name-page-version`: An admin names a version of a page, or clears its name (page editor PR 4.2). */
export class NameStorefrontPageVersion extends UseCase<
  Parameters<typeof nameVersion>[2],
  PageDetailView,
  PageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.name-page-version',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Parameters<typeof nameVersion>[2]) {
    return nameVersion(this.deps, context, input);
  }
}
