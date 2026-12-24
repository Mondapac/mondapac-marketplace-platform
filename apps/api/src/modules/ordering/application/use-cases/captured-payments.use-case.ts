import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_CAPTURED_PAYMENTS,
  type CapturedPaymentsFailure,
  type CapturedPaymentsPage,
  type CapturedPaymentsRequest,
} from '../../contracts/ordering.facade';
import type { CapturedPaymentsReader } from '../ports/captured-payments.reader';

export interface CapturedPaymentsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly payments: CapturedPaymentsReader;
}

const isInstant = (value: unknown): boolean =>
  typeof (value as { epochNanoseconds?: unknown } | null | undefined)?.epochNanoseconds ===
  'bigint';

function isValid(request: CapturedPaymentsRequest): boolean {
  const { window, after, limit } = request;
  if (!isInstant(window?.to)) return false;
  if (
    window.from !== null &&
    (!isInstant(window.from) || window.from.epochNanoseconds >= window.to.epochNanoseconds)
  ) {
    return false;
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CAPTURED_PAYMENTS) return false;
  return after === null || (typeof after === 'string' && parseId<'Order'>(after).ok);
}

/**
 * `ordering.captured-payments`: the orders whose payment was captured, with the PaymentIntent of
 * each, for payments' history of Stripe fees (net revenue PR 1.3). Rule `system`. Ids only.
 */
export class CapturedPaymentsQuery extends UseCase<
  CapturedPaymentsRequest,
  CapturedPaymentsPage,
  CapturedPaymentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.captured-payments',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CapturedPaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    request: CapturedPaymentsRequest,
  ): Promise<Result<CapturedPaymentsPage, CapturedPaymentsFailure>> {
    if (!isValid(request)) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run<CapturedPaymentsPage, CapturedPaymentsFailure>(
      context.market,
      async () => ok(await this.deps.payments.capturedPayments(context.market, request)),
      { readOnly: true },
    );
  }
}
