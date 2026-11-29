import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { StepUpProofConsumer, StepUpRefusal } from '../../../platform/authz';
import { ORDERING_PICKUP_CODE_REISSUE_STEP_UP } from '../contracts/step-up';
import { PickupCodeReissued } from '../domain/audit';
import { pickupStatusOf, type PickupCodeRecord, type PickupStatus } from '../domain/pickup-code';
import type { SellerOrder } from '../domain/order';
import { isActingAsSession } from './acting-as';
import type { OrderingDependencies } from './checkout-flow';
import { awaitsHandover } from './pickup-flow';

// An admin gives a buyer a new pickup code (BUG-016, test G-41): the old code stops working and a
// lock from wrong tries is lifted. The code is made under the buyer's key and stored exactly as the
// buyer's own renewal stores it; the admin is never shown it, and it goes into no event, log or
// audit row. The buyer reads the new code on their own order page. Needs the protected key
// `ordering.order.pickup-code-reissue` and a fresh admin two-step code spent in the same unit.

/** What the reissue needs: the ordering ports it reads and writes, and the step-up proof. */
export type PickupReissueDependencies = Pick<
  OrderingDependencies,
  'unitOfWork' | 'orders' | 'pickupCodes' | 'pickupVault' | 'audit' | 'clock'
> & {
  /** Spends the admin's fresh two-step proof in the unit of the change. */
  readonly stepUp: StepUpProofConsumer;
};

export type PickupReissueFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'ordering.order-not-found' }
  | { readonly code: 'ordering.seller-order-not-found' }
  /** The part is not a pickup, not ready, or already collected: there is no code to renew. */
  | { readonly code: 'ordering.fulfilment-conflict' }
  | { readonly code: 'second-factor.required'; readonly actionKey: string }
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string };

/** The answer: the part and the code's state. Never the code. */
export interface PickupReissueView extends PickupStatus {
  readonly sellerOrderId: string;
  readonly issuedAt: string;
}

function stepUpFailure(refusal: StepUpRefusal): PickupReissueFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

export async function reissuePickupCode(
  deps: PickupReissueDependencies,
  context: CallContext,
  input: { readonly orderId: unknown; readonly sellerOrderId: unknown },
): Promise<Result<PickupReissueView, PickupReissueFailure>> {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin' || isActingAsSession(actor)) {
    return err({ code: 'access.denied' });
  }
  const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  const fields: { path: string; code: string }[] = [];
  if (orderId === null || !orderId.ok) fields.push({ path: 'orderId', code: 'format' });
  if (sellerOrderId === null || !sellerOrderId.ok) {
    fields.push({ path: 'sellerOrderId', code: 'format' });
  }
  if (
    fields.length > 0 ||
    orderId === null ||
    !orderId.ok ||
    sellerOrderId === null ||
    !sellerOrderId.ok
  ) {
    return err({ code: 'validation.failed', fields });
  }
  const { market } = context;

  const find = async () => {
    const order = await deps.orders.findById(market, orderId.value);
    if (order === null || order.status !== 'confirmed') return null;
    const part: SellerOrder | undefined = order.sellerOrders.find(
      (seller) => seller.id === sellerOrderId.value,
    );
    return { accountId: order.accountId, part: part ?? null };
  };
  // The first unit checks the part and spends the admin's proof before any code is made: a refused
  // proof leaves no code made and thrown away. A failure after this point costs the proof (fail closed).
  const first = await deps.unitOfWork.run<
    {
      accountId: Parameters<typeof deps.pickupVault.issue>[1];
      proof: { sessionId: Id<'Session'>; verifiedAt: Temporal.Instant };
    },
    PickupReissueFailure
  >(market, async () => {
    const found = await find();
    if (found === null) return err({ code: 'ordering.order-not-found' } as const);
    if (found.part === null) return err({ code: 'ordering.seller-order-not-found' } as const);
    if (!awaitsHandover(found.part)) return err({ code: 'ordering.fulfilment-conflict' } as const);
    const spent = await deps.stepUp.consume(context, ORDERING_PICKUP_CODE_REISSUE_STEP_UP);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    return ok({
      accountId: found.accountId,
      proof: { sessionId: spent.value.sessionId, verifiedAt: spent.value.verifiedAt },
    });
  });
  if (!first.ok) return first;

  // The code is made outside the unit: it uses the buyer's key. The admin never sees it.
  const { accountId, proof } = first.value;
  const issued = await deps.pickupVault.issue(market, accountId, sellerOrderId.value);
  if (!issued.ok) return err({ code: 'ordering.fulfilment-conflict' });
  const now = deps.clock.now();

  return deps.unitOfWork.run<PickupReissueView, PickupReissueFailure>(market, async () => {
    const fresh = await find();
    if (fresh === null) return err({ code: 'ordering.order-not-found' } as const);
    if (fresh.part === null) return err({ code: 'ordering.seller-order-not-found' } as const);
    if (!awaitsHandover(fresh.part)) return err({ code: 'ordering.fulfilment-conflict' } as const);
    const record: PickupCodeRecord = {
      sellerOrderId: fresh.part.id,
      hash: issued.value.hash,
      sealed: issued.value.sealed,
      failedAttempts: 0,
      lockedAt: null,
      issuedAt: now,
    };
    // A ready pickup order always has a code; one that lost its row is given a new one.
    const written =
      (await deps.pickupCodes.replace(market, record)) ||
      (await deps.pickupCodes.insert(market, record));
    if (!written) return err({ code: 'ordering.fulfilment-conflict' } as const);
    await deps.audit.record(
      context,
      PickupCodeReissued.entry(fresh.part.id, {
        after: {
          orderId: orderId.value,
          stepUpSessionId: proof.sessionId,
          stepUpVerifiedAt: proof.verifiedAt,
        },
      }),
    );
    return ok({
      sellerOrderId: fresh.part.id,
      issuedAt: now.toString(),
      ...pickupStatusOf(record),
    });
  });
}
