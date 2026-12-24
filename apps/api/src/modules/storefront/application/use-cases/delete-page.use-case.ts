import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_ARCHIVE } from '../../contracts/permissions';
import { type PageFailure, deletePage } from '../page-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.delete-page`: A platform admin deletes a landing page that was never published, for good (the protected archive key). */
export class DeleteStorefrontPage extends UseCase<{ readonly page: unknown }, null, PageFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.delete-page',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_ARCHIVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly page: unknown }) {
    return deletePage(this.deps, context, input);
  }
}
