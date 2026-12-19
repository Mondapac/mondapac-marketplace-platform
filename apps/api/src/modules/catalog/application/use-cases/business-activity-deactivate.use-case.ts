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
  revisionOf,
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

export interface DeactivateInput {
  readonly activityId?: unknown;
  readonly version?: unknown;
  readonly replacementActivityId?: unknown;
  readonly reason?: unknown;
}

export interface DeactivateOutput {
  readonly activity: BusinessActivityView;
  /** Sellers taken off the activity, and how many of them got the replacement as main. */
  readonly moved: number;
  readonly mainMoved: number;
}

/**
 * `business-activity.deactivate` (business activities v2, phase 1): an admin makes an activity
 * inactive although sellers carry it. Sellers with it as their MAIN activity need a replacement
 * (`replacementActivityId`, active, not the same); the sellers module takes every seller off the
 * activity with a change-log row and audit row each, carrying `reason`. Order: checks, then the
 * sellers are moved (a refusal there changes nothing), then the activity turns inactive under the
 * version the admin saw. A seller assigned the activity between the two steps keeps it and shows
 * in the "approved sellers without active activity" queue. The route asks for a fresh two-step
 * code. Rule `catalog.business-activity.edit`, admin population.
 */
export class BusinessActivityDeactivate extends UseCase<
  DeactivateInput,
  DeactivateOutput,
  LifecycleFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-deactivate',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_EDIT.key] },
  };

  readonly #logger = new Logger('BusinessActivityDeactivate');

  constructor(
    gate: UseCaseGate,
    private readonly deps: LifecycleDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeactivateInput,
  ): Promise<Result<DeactivateOutput, LifecycleFailure>> {
    const result = await this.#run(context, input);
    this.#logger.log({
      msg: 'catalog.business-activity-deactivate',
      code: result.ok ? 'deactivated' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #run(
    context: CallContext,
    input: DeactivateInput,
  ): Promise<Result<DeactivateOutput, LifecycleFailure>> {
    const accountId = adminAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['activityId', 'version', 'replacementActivityId', 'reason']);
    if (!body.ok) return body;
    const id = activityIdOf(body.value['activityId'], 'activityId');
    if (!id.ok) return err({ code: 'business-activity.not-found' });
    const version = versionOf(body.value['version']);
    const reason = reasonOf(body.value['reason']);
    const problems = [version, reason].flatMap((r) => (r.ok ? [] : r.error.fields));
    let replacement: Id<'BusinessActivity'> | null = null;
    const rawReplacement = body.value['replacementActivityId'];
    if (rawReplacement !== undefined && rawReplacement !== null) {
      const parsed =
        typeof rawReplacement === 'string' ? parseId<'BusinessActivity'>(rawReplacement) : null;
      if (parsed === null || !parsed.ok)
        problems.push({ path: 'replacementActivityId', code: 'format' });
      else if (parsed.value === id.value) {
        problems.push({ path: 'replacementActivityId', code: 'same-activity' });
      } else replacement = parsed.value;
    }
    if (problems.length > 0 || !version.ok || !reason.ok) return invalidFields(problems);
    const { market } = context;

    const checked = await this.deps.unitOfWork.run<
      { readonly replacementActive: boolean },
      LifecycleFailure
    >(
      market,
      async () => {
        const found = await this.deps.activities.findById(market, id.value);
        if (found === null) return err({ code: 'business-activity.not-found' } as const);
        if (found.version !== version.value) return err({ code: 'conflict.stale' } as const);
        if (found.status === 'inactive') {
          return err({ code: 'business-activity.already-inactive' } as const);
        }
        const active =
          replacement === null
            ? new Set<Id<'BusinessActivity'>>()
            : await this.deps.activityReader.activeIds(market, [replacement]);
        return ok({ replacementActive: replacement !== null && active.has(replacement) });
      },
      { readOnly: true },
    );
    if (!checked.ok) return checked;
    if (replacement !== null && !checked.value.replacementActive) {
      return invalid('replacementActivityId', 'not-active');
    }

    // The sellers module opens its own units, so none is open here.
    const usage = await this.deps.sellerActivities.usageOf(context, [id.value]);
    if (!usage.ok) return err({ code: 'access.unavailable' });
    const counts = usage.value.get(id.value) ?? { sellerCount: 0, mainSellerCount: 0 };
    if (counts.mainSellerCount > 0 && replacement === null) {
      return invalid('replacementActivityId', 'required');
    }
    let moved = 0;
    let mainMoved = 0;
    if (counts.sellerCount > 0) {
      const done = await this.deps.sellerActivities.moveOff(context, {
        fromActivityId: id.value,
        replacementActivityId: replacement,
        reason: reason.value,
      });
      if (!done.ok) return err(done.error);
      moved = done.value.moved;
      mainMoved = done.value.mainMoved;
    }

    try {
      const saved = await this.deps.unitOfWork.run<BusinessActivityView, LifecycleFailure>(
        market,
        async () => {
          const found = await this.deps.activities.findById(market, id.value);
          if (found === null) return err({ code: 'business-activity.not-found' } as const);
          if (found.version !== version.value) return err({ code: 'conflict.stale' } as const);
          const next = setStatus(this.deps, found, 'inactive');
          await this.deps.activities.save(
            market,
            next,
            found.version,
            revisionOf(this.deps, accountId, 'deactivated', reason.value),
          );
          return ok(viewOf(next));
        },
      );
      if (!saved.ok) return saved;
      return ok({ activity: saved.value, moved, mainMoved });
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
