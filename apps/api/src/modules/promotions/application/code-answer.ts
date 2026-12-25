import type { Id, Temporal } from '@mondapac/shared-kernel';
import type {
  BuyerDiscount,
  CodeRefusal,
  CodeRefusalReason,
  QuoteResult,
} from '../contracts/promotions.facade';
import { LAYERS } from '../domain/calculation/types';
import type { DiscountType, PromotionRecord } from '../domain/promotion';
import { layerOfRecord } from '../domain/promotion';
import { FIRST_ORDER_KEY } from '../domain/redemption';
import { isOpenAt } from '../domain/promotion-hours';
import type { UsageRecord } from './ports/promotion.repository';

// What a buyer is told about the code they entered and about the discounts of the cart. Pure: the
// quote reads the facts and calls these. The rule of the refusals: a code this buyer may not use
// gets `not-usable`, the same answer as a code that does not exist, so nobody can find out which
// codes there are, whose they are or which group they belong to by trying them.

export const refuse = (reason: CodeRefusalReason): CodeRefusal => ({ reason, remaining: null });

/** The answer to every code this buyer cannot use and may not learn about. */
export const NOT_USABLE: CodeRefusal = Object.freeze(refuse('not-usable'));

/** What the refusal of a public code is worked out from. */
export interface RefusedCode {
  /** The promotion that has the code, whatever its status; null for none. */
  readonly record: PromotionRecord | null;
  /** Whether the code is for everybody, or for a group this customer is known to be in. */
  readonly forThisCustomer: boolean;
  readonly currency: string;
  readonly testMode: boolean;
  /** Whether platform money may be given in this quote (the tax ruling, or a test order). */
  readonly platformMoneyAllowed: boolean;
  readonly now: Temporal.Instant;
  readonly usage: UsageRecord | undefined;
  /** This customer's live uses of the promotion; null when nobody's uses are known. */
  readonly customerUses: number | null;
  readonly request: {
    readonly lines: readonly {
      readonly id: string;
      readonly sellerId: string;
      readonly productId: string;
    }[];
    readonly shipping: readonly unknown[];
  };
  /** Whether the promotion is for this product (its products, categories, brands, collections). */
  covers(record: PromotionRecord, productId: string): boolean;
  /** The cart priced again as if the code had no minimum spend; null when that cannot be done. */
  withoutMinimum(record: PromotionRecord): QuoteResult | null;
}

/** Why a code that took nothing off did not (see `CODE_REFUSAL_REASONS`). */
export function codeRefusalOf(input: RefusedCode): CodeRefusal {
  const { record, now } = input;
  if (record === null || !input.forThisCustomer) return NOT_USABLE;
  if (record.currency !== input.currency) return NOT_USABLE;
  if (record.testMode && !input.testMode) return NOT_USABLE;
  if (record.funding !== 'SELLER' && !input.platformMoneyAllowed) return NOT_USABLE;
  // Waiting for approval, rejected, paused or not started yet: not public (any more, or yet).
  if (record.status !== 'ACTIVE') return NOT_USABLE;
  if (record.startsAt.epochMilliseconds > now.epochMilliseconds) return NOT_USABLE;
  // Outside its hours, as before its start.
  const ended = record.endsAt !== null && record.endsAt.epochMilliseconds <= now.epochMilliseconds;
  if (!ended && !isOpenAt(record.hours, now)) return NOT_USABLE;

  const spent = input.usage?.spentMinor ?? 0n;
  if (
    ended ||
    (record.maxTotalUses !== null && (input.usage?.usesCount ?? 0) >= record.maxTotalUses) ||
    (record.budgetMinor !== null && spent >= record.budgetMinor)
  ) {
    return refuse('ended');
  }
  if (
    record.maxUsesPerCustomer !== null &&
    input.customerUses !== null &&
    input.customerUses >= record.maxUsesPerCustomer
  ) {
    return refuse('own-limit-reached');
  }
  // Before a delivery is chosen a coupon for one takes nothing off, whatever the goods.
  const isWaiting = record.oneDelivery === true && input.request.shipping.length === 0;
  if (record.minSpendMinor !== null) {
    const free = input.withoutMinimum(record);
    if (free !== null && (free.code === 'APPLIED' || isWaiting)) {
      const left = record.minSpendMinor - eligibleGoods(input, record, free);
      if (left > 0n) return { reason: 'minimum-spend', remaining: left };
    }
  }
  if (isWaiting) return refuse('delivery-not-chosen');
  return refuse('no-saving');
}

/**
 * The goods the minimum of the code is measured against, as the calculation measures them: the
 * lines it covers, after the discounts of the layers before the code's and of its own layer (the
 * calculation applies a code last in its layer), without the units of a gift with purchase and as
 * they were before that gift was spread over them.
 */
function eligibleGoods(
  { request, covers }: Pick<RefusedCode, 'request' | 'covers'>,
  record: PromotionRecord,
  priced: QuoteResult,
): bigint {
  const layer = LAYERS.indexOf(layerOfRecord({ ...record, type: record.type as DiscountType }));
  const covered = new Set(
    request.lines
      .filter(
        (line) =>
          (record.ownerSellerId === null || record.ownerSellerId === line.sellerId) &&
          (record.sellerIds.length === 0 ||
            record.sellerIds.includes(line.sellerId as Id<'Seller'>)) &&
          covers(record, line.productId),
      )
      .map((line) => line.id),
  );
  const gifts = new Map(priced.gifts.map((gift) => [gift.promotionId, gift]));
  // A gift of a later layer than the code's was not given yet when the minimum was read.
  const before = priced.applied.filter(
    ({ promotionId, layer: at }) => gifts.has(promotionId) && LAYERS.indexOf(at) <= layer,
  );
  const giftUnits = before
    .flatMap(({ promotionId }) => gifts.get(promotionId)!.lines)
    .filter(({ lineId }) => covered.has(lineId))
    .reduce((sum, { value }) => sum + value, 0n);
  const goods = priced.lines
    .filter((line) => covered.has(line.lineId))
    .reduce(
      (sum, line) =>
        sum +
        line.gross -
        line.allocations
          .filter(
            (a) =>
              a.promotionId !== record.id &&
              // It gives way to a coupon for a delivery, also while no delivery is chosen yet.
              !(record.oneDelivery === true && a.promotionId === FIRST_ORDER_KEY) &&
              !gifts.has(a.promotionId) &&
              LAYERS.indexOf(a.layer) <= layer,
          )
          .reduce((off, a) => off + a.amount, 0n),
      0n,
    );
  return goods - giftUnits;
}

/**
 * The discounts of a priced cart as the buyer's summary names them, in a fixed order: the entered
 * code, the first-order discount, the gifts, each seller's offers together, the platform's offers,
 * delivery.
 * No promotion id, name, group or funding is in it.
 */
export function buyerDiscountsOf(
  priced: QuoteResult,
  /** The promotion of the entered code, when it applied. */
  codePromotionId: string | null,
  /** The owner seller of each promotion; one that is missing or null is the platform's. */
  owners: ReadonlyMap<string, string | null>,
): BuyerDiscount[] {
  const gifts = new Set(priced.gifts.map((gift) => gift.promotionId));
  const merged = new Map<string, BuyerDiscount>();
  for (const { promotionId, layer, amount } of priced.applied) {
    if (amount <= 0n) continue;
    const kind =
      promotionId === codePromotionId
        ? 'code'
        : layer === 'SHIPPING'
          ? 'delivery'
          : promotionId === 'first-order'
            ? 'first-order'
            : gifts.has(promotionId)
              ? 'gift'
              : 'offer';
    const sellerId = kind === 'offer' || kind === 'gift' ? (owners.get(promotionId) ?? null) : null;
    const key = `${kind}|${sellerId ?? ''}`;
    merged.set(key, { kind, sellerId, amount: (merged.get(key)?.amount ?? 0n) + amount });
  }
  // A seller's offers before the platform's (`~` sorts after every id).
  const rank = ({ kind, sellerId }: BuyerDiscount) =>
    `${['code', 'first-order', 'gift', 'offer', 'delivery'].indexOf(kind)}|${sellerId ?? '~'}`;
  return [...merged.values()].sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
}
