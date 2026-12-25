import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import {
  MAX_REPEAT_BUYERS_DAYS,
  MAX_REPEAT_BUYERS_WINDOW_DAYS,
  type RepeatBuyers,
  type ReportingReadFailure,
} from '../../contracts/ordering-reporting.facade';
import type { RepeatBuyersPage } from '../ports/order-discounts.reader';
import type { OrderDiscountsDependencies } from './order-discount-facts.use-case';

const DAY_MS = 86_400_000;
/** Buyers read at once, and the most pages: a group of more than 100,000 is not answered. */
export const REPEAT_BUYERS_PAGE = 1_000;
export const REPEAT_BUYERS_MAX_PAGES = 100;

const isInstant = (value: unknown): value is Temporal.Instant =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { epochNanoseconds?: unknown }).epochNanoseconds === 'bigint';

interface Input {
  readonly window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant };
  readonly withinDays: number;
}

/**
 * `ordering.count-repeat-buyers` (marketing plan PR 0.8): of the buyers whose first order was paid
 * in a window, how many paid another order within some days of it. Two totals; no buyer leaves the
 * module. Both `commission-payouts.settlement.view` and `promotions.promotion.manage`, the keys of
 * the page that shows it; a platform admin acting as themselves only. One read-only unit.
 */
export class CountRepeatBuyers extends UseCase<Input, RepeatBuyers, ReportingReadFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.count-repeat-buyers',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderDiscountsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<RepeatBuyers, ReportingReadFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const window = input?.window;
    const days = input?.withinDays;
    if (!isInstant(window?.from) || !isInstant(window.to)) {
      return err({ code: 'validation.failed' });
    }
    const span = window.to.epochMilliseconds - window.from.epochMilliseconds;
    if (!(span > 0) || span > MAX_REPEAT_BUYERS_WINDOW_DAYS * DAY_MS) {
      return err({ code: 'validation.failed' });
    }
    if (!Number.isInteger(days) || days < 1 || days > MAX_REPEAT_BUYERS_DAYS) {
      return err({ code: 'validation.failed' });
    }
    const { market } = context;
    return this.deps.unitOfWork.run<RepeatBuyers, ReportingReadFailure>(
      market,
      async () => {
        let buyers = 0;
        let boughtAgain = 0;
        let after: RepeatBuyersPage['next'] = null;
        for (let pages = 0; pages < REPEAT_BUYERS_MAX_PAGES; pages += 1) {
          const page: RepeatBuyersPage = await this.deps.discounts.repeatBuyers(
            market,
            { from: window.from, to: window.to },
            days * 24,
            after,
            REPEAT_BUYERS_PAGE,
          );
          buyers += page.buyers;
          boughtAgain += page.boughtAgain;
          after = page.next;
          if (after === null) return ok({ buyers, boughtAgain });
        }
        // Never a rate over part of the group.
        return err({ code: 'access.unavailable' });
      },
      { readOnly: true },
    );
  }
}
