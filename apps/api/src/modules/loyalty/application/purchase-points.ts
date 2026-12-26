import { Logger } from '@nestjs/common';
import { minorUnitExponent, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { monthOf } from '../domain/activities';
import { reversedBy, type PartFacts } from '../domain/ledger';
import { pointsOfOrder } from '../domain/order-points';
import { rateFor } from '../domain/program-terms';
import { activityOffer } from './activity-points';
import type { PurchasePointsDependencies } from './loyalty-dependencies';
import {
  decideNothing,
  giveForOrder,
  settlePart,
  type GiveOutcome,
  type SettleOutcome,
} from './points-ledger';
import type { NothingReason, PointsRepository } from './ports/points.repository';
import type { Purchase, PurchasePart } from './ports/purchase-peers';

// The points of a purchase (marketing plan section 10, PR 6.1): given as pending when the order is
// paid, taken back with a refund or a lost dispute, final when the money is. The other modules are
// asked outside any unit; the ledger's own units are in `points-ledger.ts`.

const logger = new Logger('PurchasePoints');

/** How long until a part is looked at again when nothing says when it can become final. */
const LOOK_AGAIN = { hours: 24 };

/** Reads the ledger in a unit of its own. */
export async function readPoints<T>(
  { unitOfWork, points }: Pick<PurchasePointsDependencies, 'unitOfWork' | 'points'>,
  market: MarketContext,
  work: (points: PointsRepository) => Promise<T>,
): Promise<T> {
  const read = await unitOfWork.run<T, never>(market, async () => ok(await work(points)), {
    readOnly: true,
  });
  if (!read.ok) throw new Error('unreachable: the unit has no failure');
  return read.value;
}

const known = (part: PurchasePart): part is PurchasePart & { readonly goods: bigint } =>
  part.goods !== null;

/** The parts of an order that earn, or why it earns nothing. */
async function earningParts(
  { peers }: PurchasePointsDependencies,
  context: CallContext,
  { orderId, accountId, parts }: Purchase,
) {
  if (!(await peers.accountExists(context, accountId))) return 'ACCOUNT_GONE';
  const own = await peers.ownShops(context, accountId, [
    ...new Set(parts.map(({ sellerId }) => sellerId)),
  ]);
  const bought = parts.filter(({ sellerId }) => !own.includes(sellerId));
  if (bought.length === 0) return 'OWN_SHOP';
  const earning = bought.filter(known);
  if (earning.length === bought.length) return earning;
  logger.warn({
    msg: 'loyalty.purchase-amount-unknown',
    orderId,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return 'AMOUNT_UNKNOWN';
}

/**
 * Gives the points of a paid order, once: the outcome is remembered, also when it is nothing. Throws
 * when something is not known yet.
 */
export async function earnForOrder(
  deps: PurchasePointsDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
): Promise<GiveOutcome> {
  const { market } = context;
  const nothing = (reason: NothingReason) => decideNothing(deps, market, orderId, reason);
  const { enabled, taxConfirmed, timeZone } = deps.policy.settings(market);
  if (!enabled) return nothing('PROGRAM_OFF');
  if (!taxConfirmed) return nothing('TAX_NOT_CONFIRMED');

  const purchase = await deps.peers.purchase(context, orderId);
  const { accountId, currency, placedAt } = purchase;
  const terms = await readPoints(deps, market, (points) => points.programAt(market, placedAt));
  if (terms === null) return nothing('NO_RATES');
  if (terms.currency !== currency) return nothing('CURRENCY_DIFFERS');
  const parts = await earningParts(deps, context, purchase);
  if (typeof parts === 'string') return nothing(parts);

  const plan = await deps.peers.planAt(context, accountId, placedAt);
  const goods = parts.reduce((sum, part) => sum + part.goods, 0n);
  const rate = rateFor(terms, goods, plan?.id ?? null);
  const points = pointsOfOrder(parts, rate, 10n ** BigInt(minorUnitExponent(currency)));
  const earns = [...points.values()].some((given) => given > 0n);
  return giveForOrder(deps, market, {
    orderId,
    accountId,
    currency,
    placedAt,
    programVersion: terms.version,
    plan,
    rate,
    month: monthOf(placedAt, timeZone),
    // An order under one point brings nothing else either.
    activities: earns ? await activityOffer(deps, context, terms.activities, purchase) : null,
    parts: parts.map((part) => ({
      sellerId: part.sellerId,
      sellerOrderId: part.sellerOrderId,
      goods: part.goods,
      points: points.get(part.sellerOrderId) ?? 0n,
    })),
  });
}

/**
 * Brings the points of one seller's part in line with what happened to it since. Points stay pending
 * until the refund window is over and no refund, payout hold or dispute is open.
 */
export async function settleForPart(
  deps: PurchasePointsDependencies,
  context: CallContext,
  sellerOrderId: Id<'SellerOrder'>,
): Promise<SettleOutcome> {
  const { market } = context;
  const part = await readPoints(deps, market, (points) => points.findPart(market, sellerOrderId));
  if (part === null) return 'unknown-part';
  if (part.state === 'ENDED') return 'ended';
  // The release first: a refund that succeeds between the two reads is then still seen.
  const release = await deps.peers.release(context, sellerOrderId);
  const purchase = await deps.peers.purchase(context, part.orderId);
  const bought = purchase.parts.find((entry) => entry.sellerOrderId === sellerOrderId);
  if (bought === undefined) throw new Error('loyalty: the order does not have this part');
  const facts = { refundedGoods: bought.refundedGoods, disputeLost: release.disputeLost };
  // Most of what the sweep looks at is right already: no lock and no write for it.
  if (part.state === 'FINAL' && part.reversed >= reversedBy(part, facts)) return 'final';
  const now = deps.clock.now();
  const { eligibleAt } = release;
  const over = eligibleAt !== null && Temporal.Instant.compare(eligibleAt, now) <= 0;
  const final: PartFacts['final'] =
    over && !release.onHold && !bought.refundPending
      ? true
      : { checkAt: eligibleAt === null || over ? now.add(LOOK_AGAIN) : eligibleAt };
  return settlePart(deps, market, sellerOrderId, {
    ...facts,
    final,
  });
}
