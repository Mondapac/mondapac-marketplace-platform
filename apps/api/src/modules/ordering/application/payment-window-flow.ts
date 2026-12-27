import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { ChangeScope, ChangeTrail, LastChanged } from '../../../platform/audit/change-trail';
import type { StepUpProofConsumer, StepUpRefusal } from '../../../platform/authz';
import { changeReasonOf } from '../../../platform/text/change-reason';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { ORDERING_PAYMENT_WINDOW_STEP_UP } from '../contracts/step-up';
import { PaymentWindowChanged } from '../domain/audit';
import {
  DEFAULT_PAYMENT_WINDOW_MINUTES,
  isPaymentWindowMinutes,
  paymentWindowProofSubject,
  type PaymentWindow,
} from '../domain/payment-window';
import { parseVersion } from '../domain/refund-limits';
import { isActingAsSession } from './acting-as';
import type { OrderingPolicy } from './ports/ordering-policy';
import type { PaymentWindowRepository } from './ports/payment-window.repository';

// The payment time limit of card orders as an admin setting: read with
// `ordering.payment-window.view`, changed with `ordering.payment-window.manage` and a two-step code
// for exactly these minutes over exactly that version, spent in the same unit. A change is in force
// at once, for the orders placed after it; it is audited with the minutes before and after.

export interface PaymentWindowDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly windows: PaymentWindowRepository;
  readonly policy: Pick<OrderingPolicy, 'stockHoldMinutes'>;
  readonly audit: AuditWriter;
  readonly trail: ChangeTrail;
  readonly stepUp: StepUpProofConsumer;
  readonly clock: Clock;
}

/** The setting as the admin panel shows it; version 0 and no reason while never changed. */
export interface PaymentWindowView {
  readonly minutes: number;
  readonly version: number;
  /** Why it was changed last, in the admin's words. */
  readonly reason: string | null;
  /** How long the goods of an unpaid order are kept for it, whatever the limit; null: not known. */
  readonly stockHoldMinutes: number | null;
  readonly lastChanged: LastChanged | null;
}

export type PaymentWindowFailure =
  | StepUpRefusal
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** Another admin changed it since it was read: read again. */
  | { readonly code: 'conflict.retry' };

export interface PaymentWindowInput {
  readonly minutes: unknown;
  readonly reason: unknown;
  readonly expectedVersion: unknown;
}

const CHANGES: ChangeScope = { actions: [PaymentWindowChanged.action], targetId: 'payment-window' };

async function viewOf(
  deps: PaymentWindowDependencies,
  context: CallContext,
  current: PaymentWindow | null,
): Promise<PaymentWindowView> {
  return {
    minutes: current?.minutes ?? DEFAULT_PAYMENT_WINDOW_MINUTES,
    version: current?.version ?? 0,
    reason: current?.reason ?? null,
    stockHoldMinutes: deps.policy.stockHoldMinutes(context.market),
    lastChanged: current === null ? null : await deps.trail.lastChanged(context, CHANGES),
  };
}

export async function viewPaymentWindow(
  deps: PaymentWindowDependencies,
  context: CallContext,
): Promise<Result<PaymentWindowView, PaymentWindowFailure>> {
  const read = await deps.unitOfWork.run<PaymentWindow | null, PaymentWindowFailure>(
    context.market,
    async () => ok(await deps.windows.latest(context.market)),
    { readOnly: true },
  );
  return read.ok ? ok(await viewOf(deps, context, read.value)) : read;
}

/** Refused for anyone but an admin session of their own (never acting-as). The minutes it has change nothing. */
export async function setPaymentWindow(
  deps: PaymentWindowDependencies,
  context: CallContext,
  input: PaymentWindowInput,
): Promise<Result<PaymentWindowView, PaymentWindowFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin' || isActingAsSession(actor)) {
    return err({ code: 'access.denied' });
  }
  const minutes = isPaymentWindowMinutes(input?.minutes) ? input.minutes : null;
  const reason = changeReasonOf(input?.reason);
  const expectedVersion = parseVersion(input?.expectedVersion);
  if (minutes === null || reason === null || expectedVersion === null) {
    return err({
      code: 'validation.failed',
      fields: [
        ...(minutes === null ? [{ path: 'minutes', code: 'range' }] : []),
        ...(reason === null ? [{ path: 'reason', code: 'invalid' }] : []),
        ...(expectedVersion === null ? [{ path: 'expectedVersion', code: 'range' }] : []),
      ],
    });
  }
  const saved = await deps.unitOfWork.run<PaymentWindow | null, PaymentWindowFailure>(
    market,
    async () => {
      const current = await deps.windows.latest(market);
      if ((current?.version ?? 0) !== expectedVersion) return err({ code: 'conflict.retry' });
      const before = current?.minutes ?? DEFAULT_PAYMENT_WINDOW_MINUTES;
      if (before === minutes) return ok(current);
      const spent = await deps.stepUp.consume(
        context,
        ORDERING_PAYMENT_WINDOW_STEP_UP,
        paymentWindowProofSubject(minutes, expectedVersion),
      );
      if (!spent.ok) return spent;
      const next: PaymentWindow = {
        minutes,
        version: expectedVersion + 1,
        reason,
        changedAt: deps.clock.now(),
      };
      if (!(await deps.windows.append(market, next, actor.accountId))) {
        return err({ code: 'conflict.retry' });
      }
      await deps.audit.record(
        context,
        PaymentWindowChanged.entry('payment-window', {
          before: { minutes: before, version: expectedVersion },
          after: {
            minutes,
            version: next.version,
            stepUpSessionId: spent.value.sessionId,
            stepUpVerifiedAt: spent.value.verifiedAt,
          },
        }),
      );
      return ok(next);
    },
  );
  return saved.ok ? ok(await viewOf(deps, context, saved.value)) : saved;
}
