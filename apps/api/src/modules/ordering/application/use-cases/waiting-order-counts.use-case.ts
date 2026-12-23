import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { WaitingOrdersReader } from '../ports/waiting-orders.reader';

export interface WaitingOrderCountsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly orders: WaitingOrdersReader;
  readonly clock: Clock;
}

/** The most sellers one call may ask about: the sellers of one order. */
export const MAX_WAITING_COUNT_SELLERS = 100;

/**
 * `waitingOrderCounts` (Web Push, panel sound phase 2): how many paid orders of each seller wait
 * for its answer now, those past their deadline left out, as the panel's own count does. Rule
 * `system`; `notifications` puts the number, and nothing else about an order, in a phone
 * notification. A seller with none is answered 0.
 */
export class WaitingOrderCounts extends UseCase<
  { readonly sellerIds: readonly Id<'Seller'>[] },
  ReadonlyMap<Id<'Seller'>, number>,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.waiting-order-counts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WaitingOrderCountsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly sellerIds: readonly Id<'Seller'>[] },
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, number>, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const sellerIds = [...new Set(input.sellerIds)];
    if (sellerIds.length > MAX_WAITING_COUNT_SELLERS) {
      throw new RangeError('waitingOrderCounts: too many sellers in one call');
    }
    const { market } = context;
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const counts = new Map<Id<'Seller'>, number>();
        for (const sellerId of sellerIds) {
          const groups = await this.deps.orders.ofSeller(market, sellerId, now);
          counts.set(
            sellerId,
            groups.reduce((sum, group) => sum + group.count, 0),
          );
        }
        return ok(counts);
      },
      { readOnly: true },
    );
  }
}
