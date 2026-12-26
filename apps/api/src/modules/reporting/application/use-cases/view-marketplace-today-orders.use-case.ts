import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { ORDERING_ORDER_VIEW } from '../../../ordering';
import { todayOrdersOf, type TodayOrders, type TodayWindow } from '../../domain/today-so-far';
import { readTodaySoFar, type TodayDependencies } from '../today-flow';

export interface TodayOrdersAnswer extends TodayOrders {
  readonly window: TodayWindow;
}

/**
 * `reporting.view-marketplace-today-orders` (dashboard v3, PR 2): the seller orders paid today so
 * far and the buyers whose first order is among them, against the same weekday last week up to the
 * same time. Market-wide counts, never a buyer; the key of the "Seller orders paid" card, a
 * platform admin only.
 */
export class ViewMarketplaceTodayOrders extends UseCase<
  Record<string, never>,
  TodayOrdersAnswer,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-today-orders',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TodayDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<TodayOrdersAnswer, AccessDenied>> {
    const read = await readTodaySoFar('orders', this.deps, context, (currency, part) =>
      this.deps.reader.ordersOf(context.market, currency, part),
    );
    if (!read.ok) return read;
    const { window, now, before } = read.value;
    return ok({ window, ...todayOrdersOf(now, before) });
  }
}
