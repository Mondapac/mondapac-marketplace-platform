import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_FIRST_ORDER_ACCOUNTS,
  type ReportingReadFailure,
} from '../../contracts/ordering-reporting.facade';
import type { ReportingChangesDependencies } from '../reporting-changes';

const isInstant = (value: unknown): value is Temporal.Instant =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { epochNanoseconds?: unknown }).epochNanoseconds === 'bigint';

interface Input {
  readonly accountIds: readonly Id<'Account'>[];
  readonly before: Temporal.Instant;
}

/**
 * `ordering.first-orders-paid-before` (guest sign-up PR 1.2): which of the given accounts, at most
 * {@link MAX_FIRST_ORDER_ACCOUNTS}, had their first order paid before an instant. Rule `system`:
 * reporting's daily roll-up of guest sign-ups, which keeps how many, never which. One read-only
 * unit; nothing is logged.
 */
export class FirstOrdersPaidBeforeQuery extends UseCase<
  Input,
  readonly Id<'Account'>[],
  ReportingReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.first-orders-paid-before',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReportingChangesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly Id<'Account'>[], ReportingReadFailure>> {
    const accountIds: unknown = input?.accountIds;
    if (
      !Array.isArray(accountIds) ||
      accountIds.length > MAX_FIRST_ORDER_ACCOUNTS ||
      !accountIds.every((id: unknown) => typeof id === 'string' && parseId(id).ok) ||
      !isInstant(input.before)
    ) {
      return err({ code: 'validation.failed' });
    }
    if (accountIds.length === 0) return ok([]);
    return this.deps.unitOfWork.run<readonly Id<'Account'>[], ReportingReadFailure>(
      context.market,
      async () =>
        ok(
          await this.deps.changes.firstOrdersPaidBefore(
            context.market,
            input.accountIds,
            input.before,
          ),
        ),
      { readOnly: true },
    );
  }
}
