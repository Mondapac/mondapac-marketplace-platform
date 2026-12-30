import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { REPORTING_MONTH_END_CREATE, REPORTING_MONTH_END_VIEW } from '../../contracts/permissions';
import { MonthEndPackageRequested } from '../../domain/audit';
import { marketDayOf } from '../../domain/facts';
import { mayAskFor, type MonthEndMonth } from '../../domain/month-end';
import { monthStart, type MonthEndViewDependencies } from '../month-end-view';

export interface CreateMonthEndDependencies extends MonthEndViewDependencies {
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
}

/** `month-end.not-open`: the month has not ended yet, or is too long ago. */
export type CreateMonthEndFailure = AccessDenied | { readonly code: 'month-end.not-open' };

/**
 * `reporting.create-month-end` (accounting 3.2): asks for the package of an ended month; the worker makes it.
 * Keys `reporting.month-end.view` and `reporting.month-end.create`; a platform admin acting as themselves.
 * While one of the month is waiting, a second request is that one. Audited.
 */
export class CreateMonthEnd extends UseCase<
  { readonly month: MonthEndMonth },
  { readonly created: boolean },
  CreateMonthEndFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.create-month-end',
    rule: {
      kind: 'permissions',
      allOf: [REPORTING_MONTH_END_VIEW.key, REPORTING_MONTH_END_CREATE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CreateMonthEndDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { month }: { readonly month: MonthEndMonth },
  ): Promise<Result<{ readonly created: boolean }, CreateMonthEndFailure>> {
    const { actor, market } = context;
    if (!isPlatformAdminActor(actor) || actor.kind !== 'authenticated') {
      return err({ code: 'access.denied' });
    }
    const { unitOfWork, store, audit, zone, clock, ids } = this.deps;
    const now = clock.now();
    const timeZone = zone.zoneOf(market);
    if (!mayAskFor(month, marketDayOf(now, timeZone))) return err({ code: 'month-end.not-open' });
    return unitOfWork.run<{ readonly created: boolean }, CreateMonthEndFailure>(
      market,
      async () => {
        const { id, created } = await store.request(market, {
          id: ids.next<'MonthEndPackage'>(),
          month,
          requestedBy: actor.accountId,
          requestedAt: now,
        });
        if (created) {
          await audit.record(
            context,
            MonthEndPackageRequested.entry(id, {
              after: { monthStart: monthStart(month, timeZone) },
            }),
          );
        }
        return ok({ created });
      },
    );
  }
}
