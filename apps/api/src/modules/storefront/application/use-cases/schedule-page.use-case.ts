import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_PUBLISH } from '../../contracts/permissions';
import type { PageDetailView } from '../page-flow';
import { schedulePage } from '../page-schedule-flow';
import type { PageWithShowcasesFailure } from '../publish-page-with-showcases-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.schedule-page`: A platform admin schedules a page's draft for a set time in the
 * Market's zone, with an optional automatic return (page editor PR 4.1). Never a legal page.
 */
export class ScheduleStorefrontPage extends UseCase<
  { readonly page: unknown; readonly body: unknown },
  PageDetailView,
  PageWithShowcasesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.schedule-page',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_PUBLISH.key] },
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
    return schedulePage(this.deps, context, input, false);
  }
}
