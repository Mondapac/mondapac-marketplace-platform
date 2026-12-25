import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OwnOpenOrders, OwnOpenOrdersFailure } from '../../contracts';
import { mayBeOpenBetween } from '../../domain/open-between';
import type { OrderingDependencies } from '../checkout-flow';
import { readStepDeadlines } from '../store-deadlines-flow';

export interface OwnOpenOrdersBetweenInput {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/** The most open orders of one seller looked at, the oldest payment first. */
export const OPEN_ORDERS_READ_MAX = 1_000;

/**
 * `ordering.own-open-orders-between` (ADR-0064 decision 9): the open orders of the session's own
 * seller that may still need it in a time span, for the list `sellers` has confirmed before a store
 * closes for days. Rule `own-resources`, approved sellers only: whoever may close the store sees
 * these rows without the orders key, so they hold a reference, the method and times, and nothing of
 * the customer, the goods or the money. In-process only.
 */
export class OwnOpenOrdersBetween extends UseCase<
  OwnOpenOrdersBetweenInput,
  OwnOpenOrders,
  OwnOpenOrdersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.own-open-orders-between',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { from, to }: OwnOpenOrdersBetweenInput,
  ): Promise<Result<OwnOpenOrders, OwnOpenOrdersFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'seller' || !actor.sellerId) {
      return err({ code: 'access.denied' });
    }
    const { sellerId } = actor;
    if (Temporal.Instant.compare(from, to) >= 0) return err({ code: 'validation.failed' });
    const rules = await this.deps.policy.acceptanceRules(context);
    if (rules === null) return err({ code: 'ordering.check-unavailable' });
    // The grace of a deadline not stored yet, as the next step of the seller would store it.
    const deadlines = await readStepDeadlines(this.deps, context, sellerId);
    if (deadlines === null) return err({ code: 'ordering.check-unavailable' });
    const graceEnd = (start: Temporal.Instant) =>
      deadlines.collectDeadline(start) ?? start.add({ hours: rules.readyGraceHours });
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run<OwnOpenOrders, OwnOpenOrdersFailure>(
      market,
      async () => {
        const open = await this.deps.orders.openOrdersOfSeller(
          market,
          sellerId,
          OPEN_ORDERS_READ_MAX + 1,
        );
        return ok({
          orders: open
            .slice(0, OPEN_ORDERS_READ_MAX)
            .filter((order) => mayBeOpenBetween(order, { from, to }, now, graceEnd))
            .map(({ reference, deliveryMethod, deliveryWindow, acceptedAt, readyAt }) => ({
              reference,
              deliveryMethod,
              deliveryWindow,
              accepted: acceptedAt !== null,
              ready: readyAt !== null,
            })),
          more: open.length > OPEN_ORDERS_READ_MAX,
        });
      },
      { readOnly: true },
    );
  }
}
