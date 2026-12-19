import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_BUSINESS_ACTIVITY_EDIT } from '../../contracts/permissions';
import {
  activityIdOf,
  adminAccountOf,
  closedInput,
  revisionOf,
} from '../business-activities/business-activity-views';
import type {
  LifecycleDependencies,
  LifecycleFailure,
} from '../business-activities/lifecycle-support';

export interface DeleteInput {
  readonly activityId?: unknown;
}

/**
 * `business-activity.delete`: only an inactive activity is deleted, and only while no seller carries it (ADR-0040);
 * otherwise it is made inactive first. The sellers' count is read just before the delete; a count that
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
      'unitOfWork' | 'activities' | 'sellerActivities' | 'ids' | 'clock'
    >,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeleteInput,
  ): Promise<Result<{ readonly deleted: true }, LifecycleFailure>> {
    const accountId = adminAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['activityId']);
    if (!body.ok) return body;
    const id = activityIdOf(body.value['activityId'], 'activityId');
    if (!id.ok) return err({ code: 'business-activity.not-found' });
    const { market } = context;
    // Only an inactive activity is deleted: nothing can assign it any more, so the count read
    // below cannot grow before the delete (assignment checks that the activity is active).
    const state = await this.deps.unitOfWork.run<{ readonly status: string }, LifecycleFailure>(
      market,
      async () => {
        const found = await this.deps.activities.findById(market, id.value);
        return found === null
          ? err({ code: 'business-activity.not-found' } as const)
          : ok({ status: found.status });
      },
      { readOnly: true },
    );
    if (!state.ok) return state;
    if (state.value.status !== 'inactive') return err({ code: 'business-activity.not-inactive' });
    const usage = await this.deps.sellerActivities.usageOf(context, [id.value]);
    if (!usage.ok) return err({ code: 'access.unavailable' });
    if ((usage.value.get(id.value)?.sellerCount ?? 0) > 0) {
      return err({ code: 'business-activity.in-use' });
    }
    return this.deps.unitOfWork.run<{ readonly deleted: true }, LifecycleFailure>(
      market,
      async () => {
        const found = await this.deps.activities.findById(market, id.value);
        if (found === null) return err({ code: 'business-activity.not-found' } as const);
        if (found.status !== 'inactive') {
          return err({ code: 'business-activity.not-inactive' } as const);
        }
        const removed = await this.deps.activities.remove(
          market,
          id.value,
          revisionOf(this.deps, accountId, 'deleted'),
        );
        return removed
          ? ok({ deleted: true as const })
          : err({ code: 'business-activity.not-found' } as const);
      },
    );
  }
}
