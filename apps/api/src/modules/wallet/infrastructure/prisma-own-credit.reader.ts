import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { TAKEN_BACK_REASON } from '../domain/credit-settlement';
import type { OwnCreditReader } from '../application/ports/own-credit.reader';
import type {
  CreditMovement,
  CreditMovementKind,
  CreditMovementsPage,
} from '../contracts/wallet.facade';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** The journals a customer is told about, in the words of the contract. */
const KINDS: Readonly<Record<string, CreditMovementKind>> = {
  'grant-promo': 'given',
  'grant-refund': 'refund',
  capture: 'used',
  return: 'returned',
  expire: 'expired',
  clawback: 'taken-back',
  settle: 'settled',
};

/**
 * {@link OwnCreditReader} on the wallet's journals, by `(market_id, wallet_account_id, created_at,
 * id)`. The amount is the journal's leg on the customer's account; a capture has none there (the
 * hold took the credit out before), so its amount is its hold's.
 */
export class PrismaOwnCreditReader implements OwnCreditReader {
  constructor(private readonly prisma: PrismaService) {}

  async movements(
    market: MarketContext,
    accountId: Id<'Account'>,
    { limit, before }: CreditMovementsPage,
  ): Promise<readonly CreditMovement[]> {
    const walletAccountId = await this.#walletOf(market, accountId);
    if (walletAccountId === null) return [];
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const journals = await tx.walletJournal.findMany({
      where: {
        marketId,
        walletAccountId,
        kind: { in: Object.keys(KINDS) },
        ...(before === null
          ? {}
          : {
              // The redundant bound gives the index scan its start; the OR is the exact keyset.
              createdAt: { lte: toDate(before.at) },
              OR: [
                { createdAt: { lt: toDate(before.at) } },
                { createdAt: toDate(before.at), id: { lt: before.id } },
              ],
            }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: {
        id: true,
        kind: true,
        orderId: true,
        holdId: true,
        reasonCode: true,
        createdAt: true,
      },
    });
    const holdIds = journals.flatMap(({ kind, holdId }) =>
      kind === 'capture' && holdId !== null ? [holdId] : [],
    );
    const legs = await tx.walletPosting.findMany({
      where: {
        marketId,
        accountId: walletAccountId,
        journalId: { in: journals.map(({ id }) => id) },
      },
      select: { journalId: true, amountMinor: true },
    });
    const holds =
      holdIds.length === 0
        ? []
        : await tx.walletHold.findMany({
            where: { marketId, id: { in: holdIds } },
            select: { id: true, amountMinor: true },
          });
    const legOf = new Map(legs.map((leg) => [leg.journalId, leg.amountMinor]));
    const heldBy = new Map(holds.map((hold) => [hold.id, hold.amountMinor]));
    const amountOf = ({ id, kind, holdId }: (typeof journals)[number]): bigint => {
      const amount = kind === 'capture' ? heldBy.get(holdId ?? '') : legOf.get(id);
      if (amount !== undefined) return kind === 'capture' ? -amount : amount;
      // Credit given back only after its last day has no leg on the account: nothing came back.
      if (kind === 'return') return 0n;
      throw new Error(`wallet journal ${id} (${kind}) has no amount for its customer`);
    };
    return journals.map((journal) => ({
      id: journal.id as Id<'WalletJournal'>,
      // A wrong credit that an admin took back; every other clawback follows a refund.
      kind: journal.reasonCode === TAKEN_BACK_REASON ? 'corrected' : KINDS[journal.kind]!,
      amountMinor: amountOf(journal),
      orderId: journal.orderId as Id<'Order'> | null,
      at: Temporal.Instant.fromEpochMilliseconds(journal.createdAt.getTime()),
    }));
  }

  async promoSpent(
    market: MarketContext,
    accountId: Id<'Account'>,
    { from, to }: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<bigint> {
    const walletAccountId = await this.#walletOf(market, accountId);
    if (walletAccountId === null) return 0n;
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    // The holds through the captures: the journals have an index by wallet and time, the holds none.
    const captures = await tx.walletJournal.findMany({
      where: {
        marketId,
        walletAccountId,
        kind: 'capture',
        createdAt: { gte: toDate(from), lt: toDate(to) },
      },
      select: { holdId: true },
    });
    const holdIds = captures.flatMap(({ holdId }) => (holdId === null ? [] : [holdId]));
    if (holdIds.length === 0) return 0n;
    const taken = await tx.walletHoldLot.aggregate({
      where: { marketId, holdId: { in: holdIds }, lot: { source: 'promo' } },
      _sum: { amountMinor: true },
    });
    const returned = await tx.walletHoldReturn.aggregate({
      where: { marketId, holdId: { in: holdIds }, holdLot: { lot: { source: 'promo' } } },
      _sum: { amountMinor: true },
    });
    return (taken._sum.amountMinor ?? 0n) - (returned._sum.amountMinor ?? 0n);
  }

  async #walletOf(market: MarketContext, customerAccountId: Id<'Account'>): Promise<string | null> {
    const wallet = await this.prisma.tx(market).walletAccount.findFirst({
      where: { marketId: market.marketId, kind: 'credit_liability', customerAccountId },
      select: { id: true },
    });
    return wallet?.id ?? null;
  }
}
