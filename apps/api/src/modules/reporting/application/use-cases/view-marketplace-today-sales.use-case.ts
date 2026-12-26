import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { todaySalesOf, type TodayFigure, type TodayWindow } from '../../domain/today-so-far';
import { readTodaySoFar, type TodayDependencies } from '../today-flow';

export interface TodaySalesAnswer {
  readonly window: TodayWindow;
  readonly currency: string;
  readonly sales: TodayFigure<bigint>;
}

/**
 * `reporting.view-marketplace-today-sales` (dashboard v3, PR 2): the goods sold today so far, with
 * tax and before refunds (the GMV card of `period=today` gives the same amount), against the same
 * weekday last week up to the same time. Money, so the key of GMV; a platform admin only.
 */
export class ViewMarketplaceTodaySales extends UseCase<
  Record<string, never>,
  TodaySalesAnswer,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-today-sales',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TodayDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<TodaySalesAnswer, AccessDenied>> {
    const read = await readTodaySoFar('sales', this.deps, context, (currency, part) =>
      this.deps.reader.salesOf(context.market, currency, part),
    );
    if (!read.ok) return read;
    const { window, currency, now, before } = read.value;
    return ok({ window, currency, sales: todaySalesOf(now, before) });
  }
}
