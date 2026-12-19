import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import { CATALOG_BUSINESS_ACTIVITY_EDIT } from '../../contracts/permissions';
import {
  activityIdOf,
  adminAccountOf,
  closedInput,
  revisionOf,
  versionOf,
  viewOf,
  type BusinessActivityView,
} from '../business-activities/business-activity-views';
import {
  setStatus,
  type LifecycleDependencies,
  type LifecycleFailure,
} from '../business-activities/lifecycle-support';

export interface ActivateInput {
  readonly activityId?: unknown;
  readonly version?: unknown;
}

/** `business-activity.activate`: an inactive activity becomes active again (no sellers move). */
export class BusinessActivityActivate extends UseCase<
  ActivateInput,
  { readonly activity: BusinessActivityView },
  LifecycleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-activate',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<
      LifecycleDependencies,
      'unitOfWork' | 'activities' | 'clock' | 'ids'
    >,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ActivateInput,
  ): Promise<Result<{ readonly activity: BusinessActivityView }, LifecycleFailure>> {
    const accountId = adminAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['activityId', 'version']);
    if (!body.ok) return body;
    const id = activityIdOf(body.value['activityId'], 'activityId');
    if (!id.ok) return err({ code: 'business-activity.not-found' });
    const version = versionOf(body.value['version']);
    if (!version.ok) return version;
    const { market } = context;
    try {
      return await this.deps.unitOfWork.run<
        { readonly activity: BusinessActivityView },
        LifecycleFailure
      >(market, async () => {
        const found = await this.deps.activities.findById(market, id.value);
        if (found === null) return err({ code: 'business-activity.not-found' } as const);
        if (found.version !== version.value) return err({ code: 'conflict.stale' } as const);
        if (found.status === 'active') {
          return err({ code: 'business-activity.already-active' } as const);
        }
        const next = setStatus(this.deps as LifecycleDependencies, found, 'active');
        await this.deps.activities.save(
          market,
          next,
          found.version,
          revisionOf(this.deps, accountId, 'activated'),
        );
        return ok({ activity: viewOf(next) });
      });
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
