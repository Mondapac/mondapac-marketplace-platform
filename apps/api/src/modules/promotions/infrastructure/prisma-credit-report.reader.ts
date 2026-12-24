import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CreditReportReader } from '../application/ports/credit-report.reader';
import type {
  CreditReportPage,
  CreditReportRow,
  CreditReportState,
  CreditReportWindow,
} from '../contracts/promotions-reporting.facade';
import type { CreditKind } from '../domain/credit';
import { reportedKindOf } from '../domain/events';
import type { Funding } from '../domain/promotion';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** RECORDED (a test-mode note) is left out: it is not money. */
const MONEY_STATUSES = ['PENDING', 'GRANTED', 'FAILED'];
const REFERRAL_KINDS = ['REFERRER_REWARD', 'REFEREE_REWARD'];
const STATE_OF: Readonly<Record<string, CreditReportState>> = {
  PENDING: 'pending',
  GRANTED: 'granted',
  FAILED: 'failed',
};

/** Only what reporting may see: no recipient, promotion id, wallet journal or failure code. */
const SELECT = {
  id: true,
  orderId: true,
  kind: true,
  status: true,
  amountMinor: true,
  currency: true,
  createdAt: true,
  promotion: { select: { funding: true } },
  clawbacks: { where: { status: 'DONE' }, select: { clawedMinor: true } },
} as const;

interface Row {
  readonly id: string;
  readonly orderId: string | null;
  readonly kind: string;
  readonly status: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly createdAt: Date;
  readonly promotion: { readonly funding: string };
  readonly clawbacks: readonly { readonly clawedMinor: bigint | null }[];
}

function toReport(row: Row): CreditReportRow {
  const state = STATE_OF[row.status];
  if (state === undefined) throw new Error('promotions: a credit of an unknown status');
  return {
    creditId: row.id as Id<'PromotionCredit'>,
    // A referral reward names no order: the platform rewards a friend, not the order (R9).
    orderId: row.kind === 'CASHBACK' ? (row.orderId as Id<'Order'> | null) : null,
    kind: reportedKindOf(row.kind as CreditKind),
    funding: row.promotion.funding as Funding,
    state,
    amount: state === 'failed' ? 0n : row.amountMinor,
    // What the wallet really took, never what was asked for (R3).
    clawedBack: row.clawbacks.reduce((sum, clawback) => sum + (clawback.clawedMinor ?? 0n), 0n),
    currency: row.currency,
    givenAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
  };
}

/**
 * {@link CreditReportReader} on `promotions.credit_issuances` with its promotion and clawbacks
 * (this module's own tables), with `marketId` in every `where`. The orders' cashback comes by the
 * `(market_id, order_id)` index and the credits by the primary key; the window of referral rewards
 * reads the two kinds by `(market_id, kind, source_id)` and filters the instant.
 */
export class PrismaCreditReportReader implements CreditReportReader {
  constructor(private readonly prisma: PrismaService) {}

  async cashbackOfOrders(market: MarketContext, orderIds: readonly Id<'Order'>[]) {
    const rows = await this.prisma.tx(market).promotionsCreditIssuance.findMany({
      where: {
        marketId: market.marketId,
        orderId: { in: [...orderIds] },
        kind: 'CASHBACK',
        status: { in: MONEY_STATUSES },
      },
      select: SELECT,
      orderBy: { id: 'asc' },
    });
    return rows.map(toReport);
  }

  async referralCreditsOf(market: MarketContext, creditIds: readonly Id<'PromotionCredit'>[]) {
    const rows = await this.prisma.tx(market).promotionsCreditIssuance.findMany({
      where: {
        marketId: market.marketId,
        id: { in: [...creditIds] },
        kind: { in: REFERRAL_KINDS },
        status: { in: MONEY_STATUSES },
      },
      select: SELECT,
      orderBy: { id: 'asc' },
    });
    return rows.map(toReport);
  }

  async referralCreditsGiven(
    market: MarketContext,
    window: CreditReportWindow,
    after: Id<'PromotionCredit'> | null,
    limit: number,
  ): Promise<CreditReportPage> {
    const rows = await this.prisma.tx(market).promotionsCreditIssuance.findMany({
      where: {
        marketId: market.marketId,
        kind: { in: REFERRAL_KINDS },
        status: { in: MONEY_STATUSES },
        createdAt: {
          ...(window.from === null ? {} : { gte: toDate(window.from) }),
          lt: toDate(window.to),
        },
        ...(after === null ? {} : { id: { gt: after } }),
      },
      select: SELECT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    const credits = rows.slice(0, limit).map(toReport);
    const last = credits[credits.length - 1];
    return { credits, next: rows.length > limit && last !== undefined ? last.creditId : null };
  }
}
