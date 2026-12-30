import { err, ok, parseId, parseMinorUnits } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { calculateDiscounts } from '../domain/calculation/engine';
import { displayStatusOf } from '../domain/display-status';
import {
  approvalReason,
  approvalRewardOf,
  checkDraft,
  parseDraft,
  withMarketDefaults,
  type ApprovalReason,
  type FieldIssue,
  type PromotionRecord,
} from '../domain/promotion';
import { sellerCaller } from './caller';
import { factsInside, readGoodsFacts } from './goods-facts';
import type { PromotionsFailure } from './failures';
import { hoursZoneOf } from './hours';
import { activeSettings } from './market-switch';
import type { PromotionsDependencies } from './promotions-dependencies';
import { promotionsForCart } from './quote-flow';
import { usageWithCredits } from './read-flow';
import { ownViewOf, type OwnPromotionDetailView } from './views';
import { sellerActiveDays } from './write-flow';

// The seller's page and form of its own promotions (marketing plan PR 0.6): one promotion, what
// the form says before anything is saved, and "You receive" for a sample sale. The seller comes
// from the session; everything here only reads.

/** One of the seller's own promotions; an unknown one and someone else's are one answer. */
export async function viewOwn(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly promotionId?: unknown },
): Promise<Result<OwnPromotionDetailView, PromotionsFailure>> {
  const seller = sellerCaller(context);
  if (seller === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const id =
    typeof input?.promotionId === 'string' ? parseId<'Promotion'>(input.promotionId) : null;
  if (id === null || !id.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'promotionId', code: 'value' }] });
  }
  const now = deps.clock.now();
  return deps.unitOfWork.run<OwnPromotionDetailView, PromotionsFailure>(
    context.market,
    async () => {
      const record = await deps.promotions.find(context.market, id.value);
      if (record === null || record.ownerSellerId !== seller.sellerId) {
        return err({ code: 'promotions.not-found' });
      }
      const usage = await usageWithCredits(
        deps,
        context,
        [record],
        await deps.promotions.usageOf(context.market, [record.id]),
      );
      const rejections = await deps.reviews.rejectionsOf(context.market, [record.id]);
      const view = ownViewOf(record, usage.get(record.id), rejections.get(record.id) ?? null);
      return ok({
        ...view,
        displayStatus: displayStatusOf({ ...record, spentMinor: view.spentMinor }, now),
      });
    },
    { readOnly: true },
  );
}

/** What the seller's form says before anything is saved: the Market's limits and its own standing. */
export interface OwnPromotionFormOptions {
  readonly currency: string;
  readonly timeZone: string;
  /** Whose clock the hours of a discount are on: the seller's zone as a save would store it.
   * Null when it cannot be read: the form opens, and a discount with hours cannot be saved. */
  readonly hoursTimeZone: string | null;
  readonly sellerMaxDiscountBps: number;
  /** A percent discount above this waits for an admin's approval. */
  readonly approvalAboveBps: number;
  /** Everything this seller starts waits for approval: active for fewer than `newSellerDays` days. */
  readonly newSeller: boolean;
  readonly newSellerDays: number;
  /** Live and waiting promotions, and how many the Market allows. */
  readonly activeCount: number;
  readonly maxActive: number;
  /** Whether the Market has gifts with purchase. */
  readonly gifts: boolean;
  /** Whether it has discounts for a shop's new and returning customers. */
  readonly shopCustomerGroups: boolean;
  /** The days that make a customer a returning one when the seller says none; null: they must say. */
  readonly returningDays: number | null;
  /** Whether it has flash sales with a use-by or best-before date. */
  readonly nearExpirySale: boolean;
}

export async function ownFormOptions(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<OwnPromotionFormOptions, PromotionsFailure>> {
  const seller = sellerCaller(context);
  if (seller === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const { currency, timeZone, rules, maxActivePromotionsPerSeller } = switched.value;
  const now = deps.clock.now();
  const owner = { kind: 'seller', sellerId: seller.sellerId } as const;
  const hoursTimeZone = await hoursZoneOf(deps, context, owner, switched.value);
  const days = await sellerActiveDays(deps, context, owner, now);
  // The rule itself, asked for the smallest discount: only the seller's age can hold that back.
  const reason =
    days === 'platform'
      ? null
      : approvalReason({ sellerActiveDays: days, reward: { kind: 'PERCENT', bps: 1 } }, rules);
  const count = await deps.unitOfWork.run<number, PromotionsFailure>(
    context.market,
    async () => ok(await deps.promotions.countCounting(context.market, seller.sellerId, now)),
    { readOnly: true },
  );
  if (!count.ok) return count;
  return ok({
    currency,
    timeZone,
    hoursTimeZone,
    sellerMaxDiscountBps: rules.sellerMaxDiscountBps,
    approvalAboveBps: rules.priorApprovalDiscountBps,
    newSeller: reason === 'NEW_SELLER',
    newSellerDays: rules.newSellerDays,
    activeCount: count.value,
    maxActive: maxActivePromotionsPerSeller,
    gifts: rules.giftWithPurchase === true,
    shopCustomerGroups: rules.shopCustomerGroups === true,
    returningDays: rules.customerGroupReturningDays ?? null,
    nearExpirySale: rules.nearExpirySale === true,
  });
}

/** One line of the sample sale; without a product it stands for one the promotion covers. */
interface SampleLine {
  readonly productId: Id<'Product'> | null;
  readonly unitPrice: bigint;
  readonly quantity: number;
}

const MAX_SAMPLE_LINES = 20;
const MAX_SAMPLE_QUANTITY = 1000;
/** A$10,000,000.00: far above any real price, far below where a sum could not be written. */
const MAX_SAMPLE_PRICE = 1_000_000_000n;

function sampleLines(raw: unknown, fields: FieldIssue[]): readonly SampleLine[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SAMPLE_LINES) {
    fields.push({ path: 'lines', code: 'size' });
    return [];
  }
  return raw.flatMap((item: unknown, index): SampleLine[] => {
    const at = `lines.${index}`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      fields.push({ path: at, code: 'type' });
      return [];
    }
    const { productId: rawProduct, unitPriceMinor, quantity } = item as Record<string, unknown>;
    const absent = rawProduct === undefined || rawProduct === null;
    const product = typeof rawProduct === 'string' ? parseId<'Product'>(rawProduct) : null;
    if (!absent && product?.ok !== true) fields.push({ path: `${at}.productId`, code: 'value' });
    const price = parseMinorUnits(unitPriceMinor);
    if (!price.ok || price.value < 1n || price.value > MAX_SAMPLE_PRICE) {
      fields.push({ path: `${at}.unitPriceMinor`, code: 'value' });
      return [];
    }
    if (
      typeof quantity !== 'number' ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_SAMPLE_QUANTITY
    ) {
      fields.push({ path: `${at}.quantity`, code: 'value' });
      return [];
    }
    return [
      { productId: product?.ok === true ? product.value : null, unitPrice: price.value, quantity },
    ];
  });
}

/** A sample sale under a promotion that is not saved. */
export interface OwnPromotionSample {
  readonly currency: string;
  readonly goods: bigint;
  readonly discount: bigint;
  readonly buyerPays: bigint;
  readonly commissionRateBps: number;
  readonly commission: bigint;
  /** The tax rate on the commission in force now; null: none. */
  readonly commissionTaxRateBps: number | null;
  /** True when that tax is inside the rate, not added to it. False without a tax. */
  readonly commissionTaxIncluded: boolean;
  readonly commissionTax: bigint;
  /** What the ledger would credit the seller (the tax it owes included). */
  readonly sellerReceives: bigint;
  /** The commission is worked out on a general tax rate, not on a product's own. */
  readonly taxRateEstimated: boolean;
  /** Why the promotion would wait for approval once saved; null when it goes live at once. */
  readonly approval: ApprovalReason | null;
  /** The discount is held to the approval threshold until an admin has reviewed the promotion. */
  readonly heldUntilReviewed: boolean;
}

/**
 * "You receive" of the form: a small sale of this seller priced with the promotion on the page as
 * if it were live, by the same calculation as checkout and on the seller's own commission rate.
 * Only this promotion is in the sample (no other discount of the seller or the platform), and the
 * buyer is one it is meant for (a follower, the code entered). Nothing is written.
 */
export async function sampleOwnSale(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly promotion?: unknown; readonly lines?: unknown },
): Promise<Result<OwnPromotionSample, PromotionsFailure>> {
  const seller = sellerCaller(context);
  if (seller === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const owner = { kind: 'seller', sellerId: seller.sellerId } as const;

  const fields: FieldIssue[] = [];
  const lines = sampleLines(input?.lines, fields);
  const inPromotion = ({ path, code }: FieldIssue): FieldIssue => ({
    path: path === '' ? 'promotion' : `promotion.${path}`,
    code,
  });
  const parsed = parseDraft(input?.promotion);
  if (!parsed.ok) fields.push(...parsed.error.map(inPromotion));
  if (fields.length > 0 || !parsed.ok) return err({ code: 'validation.failed', fields });
  const draft = withMarketDefaults(parsed.value, settings.rules);
  const issues = checkDraft(draft, owner, settings.rules);
  if (issues.length > 0) return err({ code: 'validation.failed', fields: issues.map(inPromotion) });

  const now = deps.clock.now();
  const days = await sellerActiveDays(deps, context, owner, now);
  const approval =
    days === 'platform'
      ? null
      : approvalReason({ sellerActiveDays: days, reward: approvalRewardOf(draft) }, settings.rules);
  const record: PromotionRecord = {
    ...draft,
    // Priced as it is while it runs, like its dates.
    hours: null,
    id: deps.ids.next<'Promotion'>(),
    status: 'ACTIVE',
    ownerSellerId: seller.sellerId,
    currency: settings.currency,
    priorApproved: true,
    pausedBy: null,
    createdByAccountId: seller.accountId,
    createdAt: now,
    updatedAt: now,
  };
  const covered = record.productIds[0] ?? deps.ids.next<'Product'>();
  const cart = lines.map((line, index) => ({
    id: `sample-${index}`,
    sellerId: seller.sellerId,
    productId: line.productId ?? covered,
    unitPrice: line.unitPrice,
    quantity: line.quantity,
  }));
  // A product the seller named is asked about; the stand-in is one the promotion is for.
  const named = lines.flatMap((line) => (line.productId === null ? [] : [line.productId]));
  const goodsFacts = new Map([
    ...factsInside(record, [covered]),
    ...(await readGoodsFacts(deps, context, named, [record])),
  ]);
  const priced = (reviewed: boolean) =>
    calculateDiscounts({
      currency: settings.currency,
      lines: cart,
      shipping: [],
      promotions: promotionsForCart({
        records: [{ ...record, priorApproved: reviewed }],
        usage: new Map(),
        optIns: new Map(),
        settings,
        firstOrder: null,
        thresholds: new Map(),
        zones: [],
        testMode: false,
        // A sale that is not saved has sold nothing.
        flashRemaining: new Map([[record.id, record.flashUnitLimit ?? 0]]),
        goods: goodsFacts,
      }),
      code: record.code,
      isFirstOrder: false,
      customer: {
        daysSinceLastOrder: null,
        followedSellerIds: [seller.sellerId],
        exclusiveSellerId: seller.sellerId,
        // New to the shop, or away for exactly as long as the discount asks.
        daysSinceLastOrderBySeller: new Map([
          [seller.sellerId, record.segmentKind === 'SELLER_NEW' ? null : record.segmentMinDays],
        ]),
      },
      // Limits platform money only; there is none here.
      orderCommission: 0n,
      rules: { lineDiscountCapBps: settings.lineDiscountCapBps },
    });
  const reviewed = priced(true);
  // One that waits for approval applies only once an admin has approved it; one that goes live at
  // once is held to the approval threshold per line until it is reviewed.
  const sale = approval === null ? priced(false) : reviewed;
  if (!sale.ok || !reviewed.ok) return err({ code: 'promotions.unavailable' });

  const tax = await deps.sellerCommission.lineTaxRate(context, null);
  if (tax === null) return err({ code: 'promotions.unavailable' });
  const sellerShares = new Map(
    sale.value.lines.map((line) => [
      line.lineId,
      line.allocations.reduce((sum, part) => sum + part.sellerShare, 0n),
    ]),
  );
  let goods = 0n;
  let commission = 0n;
  let sellerReceives = 0n;
  let commissionRateBps = 0;
  let commissionTaxRateBps: number | null = null;
  let commissionTaxIncluded = false;
  let commissionTax = 0n;
  for (const line of cart) {
    const gross = line.unitPrice * BigInt(line.quantity);
    goods += gross;
    // As the ledger: on each line after the seller-funded part (plan decision 2).
    const own = await deps.sellerCommission.commissionOn(
      context,
      gross - (sellerShares.get(line.id) ?? 0n),
      settings.pricesIncludeTax,
      tax.rateBps,
      // An example cart of no product: the general rate is the estimate.
      null,
    );
    if (own === null) return err({ code: 'promotions.unavailable' });
    commission += own.commission;
    sellerReceives += own.sellerReceives;
    commissionRateBps = own.rateBps;
    commissionTaxRateBps = own.commissionTaxRateBps;
    commissionTaxIncluded = own.commissionTaxIncluded;
    commissionTax += own.commissionTax;
  }
  const discount = sale.value.totals.goodsDiscount;
  return ok({
    currency: settings.currency,
    goods,
    discount,
    buyerPays: goods - discount,
    commissionRateBps,
    commission,
    commissionTaxRateBps,
    commissionTaxIncluded,
    commissionTax,
    sellerReceives,
    taxRateEstimated: tax.estimated,
    approval,
    heldUntilReviewed: discount < reviewed.value.totals.goodsDiscount,
  });
}
