import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type {
  AccountComparisonFailure,
  AccountComparisonRequest,
  ComparablePayments,
  ContactMatches,
} from '../contracts';
import { matchContacts } from '../domain/contact-match';
import type { OrderState, ShipTo } from '../domain/order';
import type { OrderingDependencies } from './checkout-flow';

/** Every order of the account counts, whenever it was placed (the repository reads the newest 20). */
const EVER = Temporal.Instant.fromEpochMilliseconds(0);

type ComparisonDependencies = Pick<OrderingDependencies, 'unitOfWork' | 'orders' | 'shipTo'>;

/** The order and the other account's newest paid orders, in one read-only unit. */
async function ordersToCompare(
  deps: ComparisonDependencies,
  context: CallContext,
  input: AccountComparisonRequest,
): Promise<
  Result<
    { readonly order: OrderState; readonly others: readonly OrderState[] },
    AccountComparisonFailure
  >
> {
  const orderId = parseId<'Order'>(String(input?.orderId));
  const accountId = parseId<'Account'>(String(input?.otherAccountId));
  if (!orderId.ok || !accountId.ok) return err({ code: 'validation.failed' });
  const { market } = context;
  return deps.unitOfWork.run<
    { readonly order: OrderState; readonly others: readonly OrderState[] },
    AccountComparisonFailure
  >(
    market,
    async () => {
      const order = await deps.orders.findById(market, orderId.value);
      if (order === null) return err({ code: 'ordering.order-not-found' } as const);
      // An account is never compared with itself: that would answer "same" about nobody else.
      if (order.accountId === accountId.value) return err({ code: 'validation.failed' } as const);
      return ok({
        order,
        others: await deps.orders.findConfirmedSince(market, accountId.value, EVER),
      });
    },
    { readOnly: true },
  );
}

/**
 * Whether an order went to a contact the other account's orders went to too. Addresses are opened
 * outside the unit and stay in memory here; one that is gone (retention, an erased account) is not
 * compared.
 */
export async function compareOrderContact(
  deps: ComparisonDependencies,
  context: CallContext,
  input: AccountComparisonRequest,
): Promise<Result<ContactMatches, AccountComparisonFailure>> {
  const read = await ordersToCompare(deps, context, input);
  if (!read.ok) return read;
  const open = async (order: OrderState): Promise<ShipTo | null> => {
    if (order.shipToSealed === null) return null;
    const opened = await deps.shipTo.open(
      context.market,
      order.accountId as Id<'Account'>,
      order.shipToSealed,
    );
    return opened.ok ? opened.value : null;
  };
  const one = await open(read.value.order);
  if (one === null) return ok(matchContacts(null, []));
  const others = await Promise.all(read.value.others.map(open));
  return ok(
    matchContacts(
      one,
      others.flatMap((other) => (other === null ? [] : [other])),
    ),
  );
}

/** The PaymentIntents `payments` compares: the order's and the other account's newest ones. */
export async function comparablePayments(
  deps: ComparisonDependencies,
  context: CallContext,
  input: AccountComparisonRequest,
): Promise<Result<ComparablePayments, AccountComparisonFailure>> {
  const read = await ordersToCompare(deps, context, input);
  if (!read.ok) return read;
  return ok({
    order: read.value.order.stripePaymentIntentId,
    otherAccount: read.value.others.flatMap(({ stripePaymentIntentId: ref }) =>
      ref === null ? [] : [ref],
    ),
  });
}
