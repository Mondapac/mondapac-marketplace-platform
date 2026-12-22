import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  STOREFRONT_PAGE_PUBLISH,
  STOREFRONT_SHOWCASE_PUBLISH,
} from '../../contracts/permissions';
import type { PageDetailView } from '../page-flow';
import {
  publishPageWithShowcases,
  type PageWithShowcasesFailure,
} from '../publish-page-with-showcases-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.publish-page-with-showcases`: A platform admin publishes a page's draft together with
 * the draft showcases they ticked, in one unit (both protected keys; page editor 1.2).
 */
export class PublishStorefrontPageWithShowcases extends UseCase<
  { readonly page: unknown; readonly body: unknown },
  PageDetailView,
  PageWithShowcasesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.publish-page-with-showcases',
    rule: {
      kind: 'permissions',
      allOf: [STOREFRONT_PAGE_PUBLISH.key, STOREFRONT_SHOWCASE_PUBLISH.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly page: unknown; readonly body: unknown },
  ) {
    return publishPageWithShowcases(this.deps, context, input);
  }
}
