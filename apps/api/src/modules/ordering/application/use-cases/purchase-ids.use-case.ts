import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_PURCHASE_IDS,
  type PurchaseIds,
  type PurchaseIdsFailure,
  type PurchaseIdsRequest,
} from '../../contracts/ordering-purchases.facade';
import type { PurchaseIdsReader } from '../ports/purchase-ids.reader';

export interface PurchaseIdsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly purchases: PurchaseIdsReader;
}

const isInstant = (value: unknown): boolean =>
  typeof (value as { epochNanoseconds?: unknown } | null | undefined)?.epochNanoseconds ===
  'bigint';

function isValid({ from, to, after, limit }: PurchaseIdsRequest): boolean {
  if (!isInstant(from) || !isInstant(to) || from.epochNanoseconds >= to.epochNanoseconds) {
    return false;
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PURCHASE_IDS) return false;
  return after === null || (typeof after === 'string' && parseId<'Order'>(after).ok);
}

async function pageOf<K extends string>(
  { unitOfWork }: PurchaseIdsDependencies,
  market: MarketContext,
  request: PurchaseIdsRequest,
  read: () => Promise<PurchaseIds<K>>,
): Promise<Result<PurchaseIds<K>, PurchaseIdsFailure>> {
  if (!isValid(request)) return err({ code: 'validation.failed' });
  return unitOfWork.run<PurchaseIds<K>, PurchaseIdsFailure>(market, async () => ok(await read()), {
    readOnly: true,
  });
}

/**
 * `ordering.purchase-ids`: the paid orders placed in a window, for the points program's sweep, which
 * finds an order whose event was lost (marketing PR 6.1). Rule `system`. Ids only.
 */
export class PurchaseIdsQuery extends UseCase<
  PurchaseIdsRequest,
  PurchaseIds<'Order'>,
  PurchaseIdsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.purchase-ids',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurchaseIdsDependencies,
  ) {
    super(gate);
  }

  protected handle({ market }: CallContext, request: PurchaseIdsRequest) {
    return pageOf(this.deps, market, request, () =>
      this.deps.purchases.paidOrders(market, request),
    );
  }
}

/**
 * `ordering.refunded-seller-order-ids`: the seller orders refunded in a window, for the same sweep.
 * Rule `system`. Ids only.
 */
export class RefundedSellerOrderIdsQuery extends UseCase<
  PurchaseIdsRequest,
  PurchaseIds<'SellerOrder'>,
  PurchaseIdsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.refunded-seller-order-ids',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurchaseIdsDependencies,
  ) {
    super(gate);
  }

  protected handle({ market }: CallContext, request: PurchaseIdsRequest) {
    return pageOf(this.deps, market, request, () =>
      this.deps.purchases.refundedSellerOrders(market, request),
    );
  }
}
