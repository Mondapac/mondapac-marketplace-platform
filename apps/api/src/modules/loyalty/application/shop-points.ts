import { minorUnitExponent, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { giveShopPoints, settleShopPoints, type Movement, type PartFacts } from '../domain/ledger';
import type { OrderPoints } from '../domain/order-points';
import { chargeAfter, shopPointsOf, type ShopPoints } from '../domain/shop-points';
import type { LedgerDependencies, PurchasePointsDependencies } from './loyalty-dependencies';
import type { LoyaltyPolicy, ShopPointsPolicy, ShopPointsSettings } from './ports/loyalty-policy';
import type { Purchase, PurchasePart } from './ports/purchase-peers';
import type { ShopPointsGate } from './ports/shop-points-gate';
import type { OpenCharge } from './ports/shop-points.repository';

// The extra points shops give and pay for (marketing PR 6.8). They come with an order that earns points,
// in the unit that gives those, and follow the part they came with. When they become final the charge is
// written in the same unit; it reaches the shop's money ledger after it, and is tried again until it does.

export interface OpenShopPoints {
  readonly settings: ShopPointsSettings;
  readonly taxRateBps: number;
}

/**
 * Whether shops give extra points now: every switch of the Market and the tax answers. Asked before a
 * unit; throws when an answer cannot be read.
 */
export async function openShopPoints(
  {
    policy,
    shopGate,
  }: { readonly policy: LoyaltyPolicy & ShopPointsPolicy; readonly shopGate: ShopPointsGate },
  context: CallContext,
): Promise<OpenShopPoints | null> {
  const { enabled } = policy.settings(context.market);
  const settings = policy.shopPoints(context.market);
  if (!enabled || settings === null || !settings.enabled) return null;
  if (!(await policy.taxConfirmed(context))) return null;
  const answers = await shopGate.open(context);
  return answers === null ? null : { settings, taxRateBps: answers.taxRateBps };
}

/** The same for a request of a person: an answer that cannot be read is closed. */
export const openShopPointsForRequest = (
  deps: Parameters<typeof openShopPoints>[0],
  context: CallContext,
): Promise<OpenShopPoints | null> => openShopPoints(deps, context).catch(() => null);

/** What an order brings of them, before the unit that gives them. */
export type ShopGift = Omit<ShopPoints, 'createdAt'>;

/** The extra points of these parts of an order, by what each shop gave when it was placed. */
export async function shopGifts(
  deps: PurchasePointsDependencies,
  context: CallContext,
  { orderId, accountId, currency, placedAt }: Purchase,
  parts: readonly PurchasePart[],
): Promise<readonly ShopGift[]> {
  const { market } = context;
  const open = await openShopPoints(deps, context);
  if (open === null || open.settings.currency !== currency || parts.length === 0) return [];
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok(
        await deps.shopPoints.termsAt(
          market,
          parts.map(({ sellerId }) => sellerId),
          placedAt,
        ),
      ),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('unreachable: the unit has no failure');
  const terms = new Map(
    read.value
      .filter((one) => one.perMajor > 0 && one.currency === currency)
      .map((one) => [one.sellerId, one]),
  );
  const chosen = parts.filter(({ sellerId }) => (terms.get(sellerId)?.productIds ?? null) !== null);
  const offers = [...new Set(chosen.flatMap(({ lines }) => lines.map(({ offerId }) => offerId)))];
  const products =
    offers.length === 0
      ? new Map<Id<'Offer'>, Id<'Product'>>()
      : await deps.peers.productsOf(context, offers);
  const minorUnits = 10n ** BigInt(minorUnitExponent(currency));
  return parts.flatMap((part): ShopGift[] => {
    const give = terms.get(part.sellerId);
    if (give === undefined) return [];
    const wanted = give.productIds && new Set(give.productIds);
    const lines = part.lines.filter(({ offerId }) => {
      const product = products.get(offerId);
      return wanted === null || (product !== undefined && wanted.has(product));
    });
    const goods = lines.reduce((sum, line) => sum + (line.goods ?? 0n), 0n);
    const perMajor = Math.min(give.perMajor, open.settings.maxPerMajor);
    const given = shopPointsOf(part, goods, perMajor, minorUnits);
    if (given === 0n) return [];
    return [
      {
        sellerOrderId: part.sellerOrderId,
        orderId,
        accountId,
        sellerId: part.sellerId,
        termsVersion: give.version,
        offerIds: wanted && [...new Set(lines.map(({ offerId }) => offerId))].sort(),
        goods,
        given,
        reversed: 0n,
        state: 'WAITING',
        pricePer100: give.pricePer100,
        currency,
        taxRateBps: open.taxRateBps,
        settledAt: null,
      },
    ];
  });
}

/** Inside the unit, under the account's lock, after the parts of the order were written. */
export async function giveShops(
  deps: LedgerDependencies,
  market: MarketContext,
  gifts: readonly ShopGift[],
  before: Movement,
  now: Temporal.Instant,
): Promise<Movement> {
  if (gifts.length === 0) return before;
  const all = gifts.map((gift) => ({ ...gift, createdAt: now }));
  await deps.shopPoints.add(market, all);
  return giveShopPoints(before, all);
}

/** The refunded goods that earned a shop's extra points. */
export const refundedOf = (
  { offerIds }: Pick<ShopPoints, 'offerIds'>,
  part: Pick<PurchasePart, 'lines' | 'refundedGoods'>,
): bigint =>
  offerIds === null
    ? part.refundedGoods
    : part.lines
        .filter(({ offerId }) => offerIds.includes(offerId))
        .reduce((sum, line) => sum + line.refundedGoods, 0n);

/** Inside the unit, after the part was settled: brings the shop's points in line and writes the charge. */
export async function settleShop(
  deps: LedgerDependencies,
  market: MarketContext,
  { sellerOrderId, state }: OrderPoints,
  facts: Pick<PartFacts, 'disputeLost' | 'refundedGoods'>,
  before: Movement,
  now: Temporal.Instant,
): Promise<Movement> {
  const held = await deps.shopPoints.find(market, sellerOrderId);
  if (held === null) return before;
  const { shop, ...movement } = settleShopPoints(before, held, state, facts, now);
  if (shop.state === held.state && shop.reversed === held.reversed) return before;
  await deps.shopPoints.save(market, shop);
  const charge = chargeAfter(held, shop);
  if (charge !== null) {
    await deps.shopPoints.addCharge(market, {
      ...charge,
      id: deps.ids.next<'LoyaltyShopCharge'>(),
      sellerOrderId,
      createdAt: now,
    });
  }
  return movement;
}

/** Charges read at a time. */
export const CHARGES_PAGE = 100;

/** The charges that are not in the shops' money ledger yet. */
export async function openCharges(
  deps: Pick<LedgerDependencies, 'unitOfWork' | 'shopPoints'>,
  market: MarketContext,
  of: Id<'SellerOrder'> | null,
  after: Id<'LoyaltyShopCharge'> | null = null,
): Promise<readonly OpenCharge[]> {
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.shopPoints.openCharges(market, of, after, CHARGES_PAGE)),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('unreachable: the unit has no failure');
  return read.value;
}

/** Writes one charge to the shop's money ledger, which takes it once, and remembers that it did. */
export async function postCharge(
  deps: PurchasePointsDependencies,
  context: CallContext,
  { charge, points }: OpenCharge,
): Promise<void> {
  const { market } = context;
  await deps.peers.chargeShop(context, {
    chargeId: charge.id,
    kind: charge.kind,
    orderId: points.orderId,
    sellerOrderId: points.sellerOrderId,
    sellerId: points.sellerId,
    amount: charge.amount,
    currency: points.currency,
    taxRateBps: points.taxRateBps,
    at: charge.createdAt,
  });
  await deps.unitOfWork.run(market, async () => {
    await deps.shopPoints.markPosted(market, charge.id, deps.clock.now());
    return ok(undefined);
  });
}
