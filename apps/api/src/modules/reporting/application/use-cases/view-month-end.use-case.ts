import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { REPORTING_MONTH_END_VIEW } from '../../contracts/permissions';
import type { MonthEndMonth } from '../../domain/month-end';
import {
  viewMonthEnd,
  type MonthEndDetail,
  type MonthEndViewDependencies,
  type MonthEndViewFailure,
} from '../month-end-view';

export type { MonthEndDetail, MonthEndRow, MonthEndViewFailure } from '../month-end-view';

/** `reporting.view-month-end`: one month, its figures, versions and what changed. The same key. */
export class ViewMonthEnd extends UseCase<
  { readonly month: MonthEndMonth },
  MonthEndDetail,
  MonthEndViewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-month-end',
    rule: { kind: 'permissions', allOf: [REPORTING_MONTH_END_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MonthEndViewDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { month }: { readonly month: MonthEndMonth },
  ): Promise<Result<MonthEndDetail, MonthEndViewFailure>> {
    if (!isPlatformAdminActor(context.actor)) {
      return Promise.resolve(err({ code: 'access.denied' }));
    }
    return viewMonthEnd(this.deps, context, month);
  }
}
