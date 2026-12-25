import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { CouponOffer, QuoteRequest, QuoteResult } from '../contracts/promotions.facade';
import {
  couponEndsAt,
  couponReference,
  shownReward,
  withCouponTerms,
  type CouponState,
} from '../domain/coupon';
import type { PromotionRecord } from '../domain/promotion';
import type { PromotionsSettings } from './ports/promotions-policy';
import { savedCodeReference, savedCodeStateOf, type SavedCodeRecord } from '../domain/saved-code';
import { isInUse, isLimited, MAX_OWN, readCoupons, type CouponView } from './coupon-flow';
import type { PromotionsFailure } from './failures';
import { readGoodsFacts } from './goods-facts';
import { activeSettings } from './market-switch';
import type { PromotionsDependencies } from './promotions-dependencies';
import {
  checkQuoteShape,
  loadCart,
  priceCart,
  readCustomerFacts,
  recordsInPlay,
  refusalOf,
  type LoadedCart,
} from './quote-flow';

// The customer's coupons and added codes against one cart (marketing phase 1, PR 1.3), for the summary's "Your
// coupons". The cart is read once and priced once per coupon by the very calculation the quote and
// the redemption run, so the saving shown is the saving given. A page could ask for a summary per
// coupon instead, but a summary asks the couriers too and has a limit per buyer.

/** The coupons one cart is priced with; with more, those that end first. */
export const MAX_COUPON_OFFERS = 50;

const discountOf = (priced: QuoteResult): bigint =>
  priced.totals.goodsDiscount + priced.totals.shippingDiscount;

/** Something of the customer's that one cart can be priced with in the place of a code. */
interface Entry {
  /** What the cart sends as its code. */
  readonly use: string;
  /** The text of an added public code; null for the others. */
  readonly code: string | null;
  readonly isTest: boolean;
  readonly state: CouponState;
  /** The promotion as it gives here: with the coupon's own amount, when it has one. */
  readonly promotion: PromotionRecord;
  readonly endsAt: Temporal.Instant | null;
  /** What the loaded cart holds once this is entered. */
  readonly entered: Pick<LoadedCart, 'found' | 'foundHash' | 'foundAccountUses' | 'coupon' | 'own'>;
}

const couponEntry = ({ coupon, promotion, state }: CouponView): Entry => ({
  use: couponReference(coupon.id),
  code: null,
  isTest: coupon.testMode || promotion.testMode,
  state,
  promotion: withCouponTerms(promotion, coupon),
  endsAt: couponEndsAt(coupon, promotion),
  entered: {
    found: {
      promotionId: coupon.promotionId,
      maxUses: coupon.maxUses,
      maxUsesPerAccount: coupon.maxUses,
      uses: coupon.uses,
    },
    foundHash: coupon.codeHash,
    foundAccountUses: coupon.uses,
    coupon,
    own: true,
  },
});

/** A code the customer added to their account: a public one by its text, else by its reference. */
const savedEntry = (
  saved: SavedCodeRecord,
  promotion: PromotionRecord,
  now: Temporal.Instant,
): Entry => ({
  use: saved.code ?? savedCodeReference(saved.id),
  code: saved.code,
  isTest: promotion.testMode,
  state: savedCodeStateOf(saved, promotion, now),
  promotion,
  endsAt: promotion.endsAt,
  entered: {
    found: saved.limits === null ? null : { promotionId: promotion.id, ...saved.limits },
    foundHash: saved.codeHash,
    foundAccountUses: saved.limits === null ? 0 : saved.ownUses,
    coupon: null,
    own: saved.limits !== null,
  },
});

/** The customer's coupons and added codes that count for this Market now, the soonest end first. */
async function readEntries(
  deps: PromotionsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  settings: PromotionsSettings,
  now: Temporal.Instant,
): Promise<readonly Entry[]> {
  const views = await readCoupons(deps, context, accountId, MAX_OWN, null, now);
  const saved = await deps.savedCodes.listOf(context.market, accountId, MAX_OWN);
  const promotions = new Map(
    (
      await deps.promotions.findMany(context.market, [...new Set(saved.map((s) => s.promotionId))])
    ).map((promotion) => [promotion.id, promotion]),
  );
  return [
    ...views.map(couponEntry),
    ...saved.flatMap((code) => {
      const promotion = promotions.get(code.promotionId);
      // A generated code cannot be looked up without the key of its hash: the cart would refuse it.
      const isKnown = code.code !== null || deps.codeCrypto.available;
      return promotion === undefined || !isKnown ? [] : [savedEntry(code, promotion, now)];
    }),
  ]
    .filter(
      ({ isTest, state, promotion }) =>
        !isTest &&
        (state === 'ready' || state === 'held') &&
        promotion.currency === settings.currency &&
        isInUse(promotion, settings, now),
    )
    .sort(byEnd)
    .slice(0, MAX_COUPON_OFFERS);
}

/** Those with an end before those without one, the soonest first. */
function byEnd(a: Entry, b: Entry): number {
  const at = ({ endsAt }: Entry) => endsAt?.epochMilliseconds ?? Number.POSITIVE_INFINITY;
  const [first, second] = [at(a), at(b)];
  return first === second ? 0 : first - second;
}

const savingOf = (offer: CouponOffer): bigint =>
  offer.outcome.usable ? offer.outcome.saving.amount : 0n;

/** Those that save, then those that a bigger cart or a delivery makes work, then the rest. */
function rankOf({ outcome }: CouponOffer): number {
  if (outcome.usable) return 0;
  return outcome.reason === 'minimum-spend' || outcome.reason === 'delivery-not-chosen' ? 1 : 2;
}

/** The loaded cart as if the customer had entered it. Only what is good for real orders comes here. */
const withEntry = (cart: LoadedCart, { promotion, entered }: Entry): LoadedCart => ({
  ...cart,
  ...entered,
  records: cart.records.map((record) => (record.id === promotion.id ? promotion : record)),
  couponClosed: false,
});

/** The customer's coupons against the cart of `asked` (its code is ignored). */
export async function couponOffers(
  deps: PromotionsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  asked: QuoteRequest,
): Promise<Result<readonly CouponOffer[], PromotionsFailure>> {
  const request: QuoteRequest = { ...asked, code: null, customerAccountId: accountId };
  const shape = checkQuoteShape(deps, context, request);
  if (shape.issues.length > 0) return err({ code: 'validation.failed', fields: shape.issues });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) {
    return switched.error.code === 'promotions.disabled' ? ok([]) : switched;
  }
  const settings = switched.value;
  const { currency } = settings;
  const now = deps.clock.now();

  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const entries = await readEntries(deps, context, accountId, settings, now);
      if (entries.length === 0) return ok(null);
      const ids = [...new Set(entries.map((entry) => entry.promotion.id))];
      return ok({
        entries,
        usage: await deps.promotions.usageOf(context.market, ids),
        cart: await loadCart(deps, context, request, settings, now, null, true),
        customerUses: await deps.redemptions.customerUses(context.market, accountId, ids),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'promotions.unavailable' });
  if (read.value === null) return ok([]);
  const { entries, usage, customerUses } = read.value;
  // A coupon's promotion that does not touch this cart is not among its records, nor are its uses.
  const cart: LoadedCart = {
    ...read.value.cart,
    customerUses: new Map([...(read.value.cart.customerUses ?? []), ...customerUses]),
  };

  const flash = cart.records.filter((record) => record.type === 'FLASH_SALE');
  const sold =
    flash.length === 0
      ? null
      : await deps.flashSales.soldUnits(
          context,
          flash.map((record) => record.id),
        );
  // An added code may be for a group of customers, so its promotion's facts are read too.
  const customer = await readCustomerFacts(
    deps,
    context,
    request,
    settings.rules,
    [...recordsInPlay(cart, null), ...entries.map((entry) => entry.promotion)],
    now,
  );
  const goods = await readGoodsFacts(
    deps,
    context,
    request.lines.map((line) => line.productId),
    cart.records,
  );
  const without = priceCart(request, settings, cart, sold, customer, goods, null);
  if (!without.ok) return without;

  const outcomeOf = async (
    entry: Entry,
  ): Promise<Result<CouponOffer['outcome'], PromotionsFailure>> => {
    if (entry.state === 'held') return ok({ usable: false, reason: 'held', remaining: null });
    const code = entry.use;
    const entered = withEntry(cart, entry);
    const priceWith = (loaded: LoadedCart) =>
      priceCart(request, settings, loaded, sold, customer, goods, code);
    const priced = priceWith(entered);
    if (!priced.ok) return priced;
    if (priced.value.code === 'APPLIED') {
      const saving = discountOf(priced.value) - discountOf(without.value);
      return ok(
        saving > 0n
          ? { usable: true, saving: money(saving, currency) }
          : { usable: false, reason: 'no-saving', remaining: null },
      );
    }
    const refused = await refusalOf(
      deps,
      context,
      request,
      settings,
      entered,
      customer,
      goods,
      code,
      now,
      {
        price: (records) => {
          const again = priceWith({ ...entered, records });
          return again.ok ? again.value : null;
        },
      },
      { record: entry.promotion, usage: usage.get(entry.promotion.id) },
    );
    if (!refused.ok) return refused;
    const { reason, remaining } = refused.value;
    return ok({
      usable: false,
      reason,
      remaining: remaining === null ? null : money(remaining, currency),
    });
  };

  const offers: CouponOffer[] = [];
  for (const entry of entries) {
    const { use, code, promotion, endsAt } = entry;
    const outcome = await outcomeOf(entry);
    if (!outcome.ok) return outcome;
    // A code the customer may no longer use (its group's, after they left it) says nothing at all.
    if (!outcome.value.usable && outcome.value.reason === 'not-usable') continue;
    const reward = shownReward(promotion);
    offers.push({
      use,
      code,
      reward:
        reward.kind === 'FREE_DELIVERY'
          ? { kind: 'free-delivery' }
          : reward.kind === 'PERCENT'
            ? { kind: 'percent', bps: reward.bps }
            : { kind: 'fixed', amount: money(reward.amount, currency) },
      cap: promotion.capMinor === null ? null : money(promotion.capMinor, currency),
      endsAt,
      timeZone: settings.timeZone,
      limitedItems: isLimited(promotion),
      outcome: outcome.value,
    });
  }
  // The biggest saving first; the same rank and saving by their end (the sort is stable and the
  // coupons are in that order already).
  return ok(
    offers.sort((a, b) => {
      const rank = rankOf(a) - rankOf(b);
      if (rank !== 0) return rank;
      const [first, second] = [savingOf(a), savingOf(b)];
      return first === second ? 0 : first > second ? -1 : 1;
    }),
  );
}
