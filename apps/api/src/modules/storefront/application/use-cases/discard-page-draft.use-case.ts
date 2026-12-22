import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_EDIT } from '../../contracts/permissions';
import { type PageDetailView, type PageFailure, discardDraft } from '../page-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.discard-page-draft`: An admin drops a page draft's changes: it goes back to the published version (page editor PR 4.2). */
export class DiscardStorefrontPageDraft extends UseCase<
  Parameters<typeof discardDraft>[2],
  PageDetailView,
  PageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.discard-page-draft',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Parameters<typeof discardDraft>[2]) {
    return discardDraft(this.deps, context, input);
  }
}
