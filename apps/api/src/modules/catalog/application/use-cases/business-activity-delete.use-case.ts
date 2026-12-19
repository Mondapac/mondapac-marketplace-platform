import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import { CATALOG_BUSINESS_ACTIVITY_EDIT } from '../../contracts/permissions';
import {
  activityIdOf,
  adminAccountOf,
  closedInput,
  invalid,
  invalidFields,
  versionOf,
  viewOf,
  type BusinessActivityView,
} from '../business-activities/business-activity-views';
import {
  reasonOf,
  setStatus,
  type LifecycleDependencies,
  type LifecycleFailure,
} from '../business-activities/lifecycle-support';

export interface DeleteInput {
  readonly activityId?: unknown;
}

/**
 * `business-activity.delete`: an activity is deleted only while no seller carries it (ADR-0040);
 * otherwise it is made inactive. The sellers' count is read just before the delete; a count that
 * cannot be read is `access.unavailable`, never "unused". The route asks for a fresh two-step code.
 */
export class BusinessActivityDelete extends UseCase<
  DeleteInput,
  { readonly deleted: true },
  LifecycleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-delete',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<
      LifecycleDependencies,
      'unitOfWork' | 'activities' | 'sellerActivities'
    >,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeleteInput,
  ): Promise<Result<{ readonly deleted: true }, LifecycleFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['activityId']);
    if (!body.ok) return body;
    const id = activityIdOf(body.value['activityId'], 'activityId');
    if (!id.ok) return err({ code: 'business-activity.not-found' });
    const { market } = context;
    const usage = await this.deps.sellerActivities.usageOf(context, [id.value]);
    if (!usage.ok) return err({ code: 'access.unavailable' });
    if ((usage.value.get(id.value)?.sellerCount ?? 0) > 0) {
      return err({ code: 'business-activity.in-use' });
    }
    return this.deps.unitOfWork.run<{ readonly deleted: true }, LifecycleFailure>(
      market,
      async () => {
        const removed = await this.deps.activities.remove(market, id.value);
        return removed
          ? ok({ deleted: true as const })
          : err({ code: 'business-activity.not-found' } as const);
      },
    );
  }
}
