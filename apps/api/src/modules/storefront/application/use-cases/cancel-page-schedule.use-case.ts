import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_PUBLISH } from '../../contracts/permissions';
import type { PageDetailView, PageFailure } from '../page-flow';
import { cancelPageSchedule } from '../page-schedule-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.cancel-page-schedule`: A platform admin cancels a page's waiting schedule, or the
 * automatic return of one that has published (page editor PR 4.1).
 */
export class CancelStorefrontPageSchedule extends UseCase<
  { readonly page: unknown; readonly schedule: unknown },
  PageDetailView,
  PageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.cancel-page-schedule',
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
    input: { readonly page: unknown; readonly schedule: unknown },
  ) {
    return cancelPageSchedule(this.deps, context, input);
  }
}
