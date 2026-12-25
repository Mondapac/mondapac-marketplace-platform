import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import {
  BOUGHT_AGAIN_DAYS,
  boughtAgainGroup,
  boughtAgainOf,
  firstOrderEffectOf,
  friendInvitesOf,
  newBuyersOf,
  type FriendInvites,
  type NewBuyers,
} from '../../domain/new-buyers';
import { windowOf, type ResolvedPeriod } from '../../domain/period';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import {
  marketingSection,
  readRows,
  warnReadFailed,
  type MarketingDependencies,
  type MarketingScope,
} from '../marketing-flow';
import { placedWindowOf } from '../order-origins';
import type { CampaignReportReader } from '../ports/campaign-report-reader';
import type { CampaignSources } from '../ports/campaign-sources';
import type { MarketingSourceFailure } from '../ports/marketing-sources';

export interface NewBuyersDependencies extends MarketingDependencies {
  readonly origins: Pick<CampaignSources, 'orderSources'>;
  readonly orders: Pick<CampaignReportReader, 'sellerOrdersOf'>;
}

export interface NewBuyersAnswer {
  readonly period: ResolvedPeriod;
  readonly generatedAt: Temporal.Instant;
  readonly currency: string;
  readonly buyers: NewBuyers;
}

/**
 * How long another module may take over its part ("bought again", the friends' invites). Less than
 * the dashboard waits for the whole section (1.5 s), so a slow one leaves the other figures standing.
 */
export const PART_TIMEOUT_MS = 1_000;

/** The answer, or `access.unavailable` once the time is over; a late answer or failure is dropped. */
async function inTime<T>(
  answer: Promise<Result<T, MarketingSourceFailure>>,
  ms: number,
): Promise<Result<T, MarketingSourceFailure>> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<Result<T, MarketingSourceFailure>>((resolve) => {
    timer = setTimeout(() => resolve(err({ code: 'access.unavailable' })), ms);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `reporting.view-marketplace-new-buyers` (marketing plan PR 0.8): the buyers whose first order was
 * paid in the period, first against repeat seller orders, how many of an earlier group bought again
 * within 30 days (ordering's two totals), what the Market's first-order discount did, and how many a
 * friend's invite brought (marketing's order sources). Counts only: reporting holds no customer. Keys `commission-payouts.settlement.view` and
 * `promotions.promotion.manage`, a platform admin acting as themselves. When ordering cannot answer,
 * or not in time, only "bought again" is missing; the same goes for marketing and the invites, which
 * are left out for a caller without marketing's own key and where the Market has no marketing.
 */
export class ViewMarketplaceNewBuyers extends UseCase<KpiInput, NewBuyersAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-new-buyers',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: NewBuyersDependencies,
    private readonly partTimeoutMs = PART_TIMEOUT_MS,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<NewBuyersAnswer, KpiFailure>> {
    const { market } = context;
    return marketingSection('new-buyers', this.deps, context, input, async (scope) => {
      const { period, currency } = scope;
      const group = boughtAgainGroup(period, scope.today);
      const [rows, running, again, friends] = await Promise.all([
        readRows(this.deps, context, (reader) =>
          Promise.all([
            reader.buyerCounts(market, currency, period.current),
            reader.buyerCounts(market, currency, period.previous),
            reader.discountTotals(market, currency, period.current),
            reader.historyRead(market),
          ]),
        ),
        this.deps.sources.running(context, [], 1),
        inTime(
          this.deps.sources.repeatBuyers(context, windowOf(group, scope.zone), BOUGHT_AGAIN_DAYS),
          this.partTimeoutMs,
        ),
        inTime(this.friendBuyers(context, scope), this.partTimeoutMs),
      ]);
      if (!running.ok) return running;
      if (!again.ok && again.error.code !== 'access.unavailable') return again;
      const [current, previous, totals, historyRead] = rows;
      const firstOrder = totals.byKind.find((row) => row.kind === 'first-order');
      return ok({
        period,
        generatedAt: scope.generatedAt,
        currency,
        buyers: newBuyersOf(
          current,
          previous,
          boughtAgainOf(group, again.ok ? again.value : null),
          firstOrderEffectOf({
            on: running.value.firstOrderOn,
            historyRead,
            orders: firstOrder?.uses ?? 0,
            cost: firstOrder?.amount ?? 0n,
            newBuyers: current.newBuyers,
          }),
          friendsOf(friends, current.newBuyers),
        ),
      });
    });
  }

  /** The new buyers whose first order a friend's invite brought; a partner's code goes first. */
  private async friendBuyers(
    context: CallContext,
    { period, currency, zone }: MarketingScope,
  ): Promise<Result<number, MarketingSourceFailure>> {
    try {
      const placed = placedWindowOf(windowOf(period.current, zone));
      const sources = await this.deps.origins.orderSources(context, placed);
      if (!sources.ok) {
        // Marketing is off in the Market: no invite brought anybody.
        return sources.error.code === 'marketing.unavailable' ? ok(0) : err(sources.error);
      }
      const { orders } = sources.value;
      if (orders === null) return err({ code: 'access.unavailable' });
      const invited = orders.filter((one) => one.friendIfFirst).map((one) => one.orderId);
      if (invited.length === 0) return ok(0);
      const sellerOrders = await readRows(
        { unitOfWork: this.deps.unitOfWork, reader: this.deps.orders },
        context,
        (reader) => reader.sellerOrdersOf(context.market, currency, invited, period.current),
      );
      // Each checkout once, cancelled ones too: as the new buyers are counted.
      const first = sellerOrders.filter((one) => one.buyerFirstOrder === true);
      return ok(new Set(first.map((one) => one.orderId)).size);
    } catch (error) {
      warnReadFailed('new-buyers.friend-invites', context, error);
      return err({ code: 'access.unavailable' });
    }
  }
}

/** A refusal of marketing's own key leaves the line out; the page's two keys do not need it. */
function friendsOf(
  answer: Result<number, MarketingSourceFailure>,
  newBuyers: number,
): FriendInvites | null {
  if (answer.ok) return friendInvitesOf(answer.value, newBuyers);
  return answer.error.code === 'access.unavailable' ? friendInvitesOf(null, newBuyers) : null;
}
