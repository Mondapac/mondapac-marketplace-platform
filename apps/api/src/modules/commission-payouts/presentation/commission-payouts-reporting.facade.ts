import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CommissionRewardCostQuery } from '../application/use-cases/commission-reward-cost.use-case';
import type { DeliveryCreditsQuery } from '../application/use-cases/delivery-credits.use-case';
import type { LedgerEntriesRecordedQuery } from '../application/use-cases/ledger-entries-recorded.use-case';
import type { LedgerNetRevenueEntriesQuery } from '../application/use-cases/ledger-net-revenue-entries.use-case';
import type { LedgerReportEntriesQuery } from '../application/use-cases/ledger-report-entries.use-case';
import type {
  CommissionPayoutsReportingFacade,
  LedgerReportWindow,
} from '../contracts/commission-payouts-reporting.facade';

/** Passes the caller's `CallContext` unchanged to one use case each, so the gate runs. */
export class CommissionPayoutsReportingFacadeImplementation implements CommissionPayoutsReportingFacade {
  constructor(
    private readonly entries: LedgerReportEntriesQuery,
    private readonly recorded: LedgerEntriesRecordedQuery,
    private readonly credits: DeliveryCreditsQuery,
    private readonly netRevenue: LedgerNetRevenueEntriesQuery,
    private readonly rewardCost: CommissionRewardCostQuery,
  ) {}

  ledgerReportEntries(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ) {
    return this.entries.execute(context, request);
  }

  deliveryCredits(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ) {
    return this.credits.execute(context, request);
  }

  ledgerNetRevenueEntries(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ) {
    return this.netRevenue.execute(context, request);
  }

  ledgerEntriesRecorded(
    context: CallContext,
    request: {
      readonly window: LedgerReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ) {
    return this.recorded.execute(context, request);
  }

  commissionRewardCost(
    context: CallContext,
    request: Parameters<CommissionPayoutsReportingFacade['commissionRewardCost']>[1],
  ) {
    return this.rewardCost.execute(context, request);
  }
}
