import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_PUBLISH, STOREFRONT_SHOWCASE_PUBLISH } from '../../contracts/permissions';
import type { PageDetailView } from '../page-flow';
import { schedulePage } from '../page-schedule-flow';
import type { PageWithShowcasesFailure } from '../publish-page-with-showcases-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.schedule-page-with-showcases`: A platform admin schedules a page's draft together
 * with the draft showcases they ticked; the worker publishes them all in one unit at the time
 * (both protected keys; page editor PR 4.1).
 */
export class ScheduleStorefrontPageWithShowcases extends UseCase<
  { readonly page: unknown; readonly body: unknown },
  PageDetailView,
  PageWithShowcasesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.schedule-page-with-showcases',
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
    return schedulePage(this.deps, context, input, true);
  }
}
