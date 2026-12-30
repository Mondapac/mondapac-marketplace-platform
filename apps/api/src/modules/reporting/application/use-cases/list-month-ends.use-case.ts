import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { REPORTING_MONTH_END_VIEW } from '../../contracts/permissions';
import { listMonthEnds, type MonthEndList, type MonthEndViewDependencies } from '../month-end-view';

export type { MonthEndList } from '../month-end-view';

export interface ListMonthEndsInput {
  /** Null: the newest year with a month to show. */
  readonly year: number | null;
}

/**
 * `reporting.list-month-ends` (accounting 3.2): the ended months of a year and the package of each. Key
 * `reporting.month-end.view`; a platform admin acting as themselves.
 */
export class ListMonthEnds extends UseCase<ListMonthEndsInput, MonthEndList, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.list-month-ends',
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
    { year }: ListMonthEndsInput,
  ): Promise<Result<MonthEndList, AccessDenied>> {
    if (!isPlatformAdminActor(context.actor)) {
      return Promise.resolve(err({ code: 'access.denied' }));
    }
    return listMonthEnds(this.deps, context, year);
  }
}
