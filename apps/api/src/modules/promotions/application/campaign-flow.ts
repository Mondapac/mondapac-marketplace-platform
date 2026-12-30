import { err, ok, parseId, parseMinorUnits } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { floorShare } from '../domain/calculation/allocation';
import { calculateDiscounts } from '../domain/calculation/engine';
import type { Reward } from '../domain/calculation/types';
import { platformShareBps, type PromotionRecord } from '../domain/promotion';
import type { PromotionHours } from '../domain/promotion-hours';
import { ownSaleSplit } from '../domain/seller-payout';
import { sellerCaller } from './caller';
import type { FieldIssue, PromotionsFailure } from './failures';
import { factsInside, readGoodsFacts } from './goods-facts';
import type { OptInRecord } from './ports/opt-in.repository';
import { activeSettings } from './market-switch';
import type { PromotionsDependencies } from './promotions-dependencies';
import { promotionsForCart } from './quote-flow';
import { soldLongEnoughAt } from './was-price-flow';

// A seller's view of the co-funded campaigns it may join, and the preview of what it gets from a
// sale. The seller comes from the session, never from the request. The seller sees its own share
// of a discount and the platform's share as a percentage, never the platform's budget or spend.

/** How many of the campaign's products the seller sells are named; `count` says how many there are. */
const MAX_ELIGIBLE_IDS = 100;

/** A campaign a seller may join, as the seller sees it. */
export interface SellerCampaignView {
  readonly id: Id<'Promotion'>;
  readonly name: string;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
  /** The hours and weekdays it runs in, on the Market's clock; null for any time. */
  readonly hours: PromotionHours | null;
  /** True once the campaign has started; the seller may then no longer leave it on its own. */
  readonly started: boolean;
  readonly testMode: boolean;
  readonly reward: Reward;
  /** The part of the discount the platform pays, in basis points of the discount. */
  readonly platformShareBps: number;
  /** For a percentage reward: what the seller pays and what the platform pays, in basis points of the price. */
  readonly sellerPaysBps: number | null;
  readonly platformPaysBps: number | null;
  readonly minSpendMinor: bigint | null;
  /** The most the discount can be on one order: of a percentage, and of the whole campaign. */
  readonly capMinor: bigint | null;
  readonly maxPerOrderMinor: bigint | null;
  readonly combinable: boolean;
  readonly currency: string;
  /** The version of the terms: a join names it, so nobody joins terms they did not see. */
  readonly updatedAt: Temporal.Instant;
  readonly optedIn: boolean;
  readonly optedInAt: Temporal.Instant | null;
  /** When the seller was last taken out: it left, or an admin changed the terms. Null when it is in. */
  readonly leftAt: Temporal.Instant | null;
  /**
   * Which of the seller's products the campaign covers: `ALL` (no product is excluded; `count` is
   * null), `LISTED` (the campaign names products; `count` is how many of them the seller sells, null
   * when that could not be read, and `productIds` are those, at most 100), or `CATEGORIES` / `BRANDS`
   * (the seller's products in the ones of `groupIds`, now and later; `count` is null).
   */
  readonly eligible: {
    readonly scope: 'ALL' | 'LISTED' | 'CATEGORIES' | 'BRANDS';
    readonly count: number | null;
    readonly productIds: readonly Id<'Product'>[];
    readonly groupIds: readonly string[];
  };
}

function campaignView(
  record: PromotionRecord,
  now: Temporal.Instant,
  optIn: OptInRecord | null,
  sold: readonly Id<'Product'>[] | null,
): SellerCampaignView {
  const optedIn = optIn !== null && optIn.withdrawnAt === null;
  const share = platformShareBps(record.funding, record.platformSplitBps);
  const percent = record.reward.kind === 'PERCENT' ? record.reward.bps : null;
  const platformPays = percent === null ? null : Number(floorShare(BigInt(percent), share));
  return {
    id: record.id,
    name: record.name,
    startsAt: record.startsAt,
    endsAt: record.endsAt,
    hours: record.hours,
    started: record.startsAt.epochMilliseconds <= now.epochMilliseconds,
    testMode: record.testMode,
    reward: record.reward,
    platformShareBps: share,
    sellerPaysBps: percent === null || platformPays === null ? null : percent - platformPays,
    platformPaysBps: platformPays,
    minSpendMinor: record.minSpendMinor,
    capMinor: record.capMinor,
    maxPerOrderMinor: record.maxPerOrderMinor,
    combinable: record.combinable,
    currency: record.currency,
    updatedAt: record.updatedAt,
    optedIn,
    optedInAt: optedIn ? optIn.optedInAt : null,
    leftAt: optIn?.withdrawnAt ?? null,
    eligible: eligibleOf(record, sold),
  };
}

function eligibleOf(
  record: PromotionRecord,
  sold: readonly Id<'Product'>[] | null,
): SellerCampaignView['eligible'] {
  const unlisted = { count: null, productIds: [] };
  if (record.categoryIds.length > 0) {
    return { scope: 'CATEGORIES', ...unlisted, groupIds: record.categoryIds };
  }
  if (record.brandIds.length > 0) {
    return { scope: 'BRANDS', ...unlisted, groupIds: record.brandIds };
  }
  if (record.productIds.length === 0) return { scope: 'ALL', ...unlisted, groupIds: [] };
  return {
    scope: 'LISTED',
    count: sold?.length ?? null,
    productIds: sold?.slice(0, MAX_ELIGIBLE_IDS) ?? [],
    groupIds: [],
  };
}

/** `promotions.list-seller-campaigns`: the open co-funded campaigns, split by opted in or not. */
export async function listSellerCampaigns(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<readonly SellerCampaignView[], PromotionsFailure>> {
  const seller = sellerCaller(context);
  if (seller === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const now = deps.clock.now();

  const read = await deps.unitOfWork.run<
    {
      records: readonly PromotionRecord[];
      optIns: ReadonlyMap<Id<'Promotion'>, OptInRecord>;
    },
    PromotionsFailure
  >(
    context.market,
    async () => {
      const records = await deps.promotions.listOpenCampaigns(context.market, now, seller.sellerId);
      // One snapshot: whether the seller is in, read in the same unit as the campaigns.
      const optIns = await deps.optIns.ofSeller(
        context.market,
        seller.sellerId,
        records.map((record) => record.id),
      );
      return ok({ records, optIns });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;

  // The catalogue is another module's read: outside any unit, one question per campaign that
  // names products.
  const views: SellerCampaignView[] = [];
  for (const record of read.value.records) {
    let sold: readonly Id<'Product'>[] | null = null;
    if (record.productIds.length > 0) {
      const found = await deps.sellerCatalogue.sellsProducts(
        context,
        seller.sellerId,
        record.productIds,
      );
      sold = found === null ? null : record.productIds.filter((id) => found.has(id));
    }
    views.push(campaignView(record, now, read.value.optIns.get(record.id) ?? null, sold));
  }
  return ok(views);
}

/** What `previewSellerPayout` answers: the money of one sale, and the was-price verdict. */
export interface SellerPayoutPreviewView {
  readonly currency: string;
  readonly price: bigint;
  readonly discount: bigint;
  /** The part of the discount the seller pays. */
  readonly sellerFunded: bigint;
  /** The part of the discount the platform pays. */
  readonly platformFunded: bigint;
  readonly shopperPays: bigint;
  readonly commissionRateBps: number;
  /** The tax rate of the line, read on the server (the Offer's category under the strategy). */
  readonly taxRateBps: number;
  /** True when no Offer was named: the rate is the one for a line in no category, an estimate. */
  readonly taxRateEstimated: boolean;
  /** The price less the seller-funded part, less the line's tax when prices include tax. */
  readonly commissionBase: bigint;
  readonly commission: bigint;
  /** The tax rate on the commission in force now; null: none. */
  readonly commissionTaxRateBps: number | null;
  /** True when that tax is inside the rate, not added to it. False without a tax. */
  readonly commissionTaxIncluded: boolean;
  readonly commissionTax: bigint;
  /** `commissionBase − commission − its tax`: before delivery and before tax. */
  readonly sellerGets: bigint;
  /**
   * The price less the seller-funded part, less the commission and its tax: what the ledger credits the seller
   * for the sale, before delivery (it includes the tax the seller owes when prices include tax).
   */
  readonly sellerReceives: bigint;
  /** The same for a sale at the full price: what the discount costs the seller is the difference. */
  readonly sellerReceivesWithout: bigint;
  /** Null when no Offer was asked about. */
  readonly wasPrice: { readonly eligible: boolean } | null;
}

interface PreviewInput {
  readonly promotionId?: unknown;
  readonly discountBps?: unknown;
  readonly priceMinor?: unknown;
  readonly offerId?: unknown;
  readonly variantId?: unknown;
}

const MAX_PRICE = 10n ** 12n;

/**
 * `promotions.preview-seller-payout`: for one unit at a price, what the shopper pays and what the
 * seller gets, with the seller's own commission rate. Either `promotionId` (a campaign the seller
 * may join) or `discountBps` (the seller's own percentage sale price). With `offerId` and
 * `variantId` of the seller's own sell unit it also says whether the price it has now may show as
 * a struck-through earlier price once the sale starts, and the line's tax rate is that Offer's own
 * (otherwise the rate of a line in no category, marked as an estimate). Money is shown only when
 * the commission and tax rates are known; one that cannot be read is `promotions.unavailable`.
 */
export async function previewSellerPayout(
  deps: PromotionsDependencies,
  context: CallContext,
  input: PreviewInput,
): Promise<Result<SellerPayoutPreviewView, PromotionsFailure>> {
  const seller = sellerCaller(context);
  if (seller === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;

  const issues: FieldIssue[] = [];
  const price = typeof input?.priceMinor === 'string' ? parseMinorUnits(input.priceMinor) : null;
  if (price === null || !price.ok || price.value < 1n || price.value > MAX_PRICE) {
    issues.push({ path: 'priceMinor', code: 'value' });
  }
  const hasCampaign = input?.promotionId !== undefined;
  const hasOwn = input?.discountBps !== undefined;
  if (hasCampaign === hasOwn) {
    issues.push({ path: hasCampaign ? 'discountBps' : 'promotionId', code: 'one-of' });
  }
  const promotionId =
    hasCampaign && typeof input.promotionId === 'string'
      ? parseId<'Promotion'>(input.promotionId)
      : null;
  if (hasCampaign && (promotionId === null || !promotionId.ok)) {
    issues.push({ path: 'promotionId', code: 'value' });
  }
  if (
    hasOwn &&
    (typeof input.discountBps !== 'number' ||
      !Number.isInteger(input.discountBps) ||
      input.discountBps < 1 ||
      input.discountBps > settings.rules.sellerMaxDiscountBps)
  ) {
    issues.push({ path: 'discountBps', code: 'value' });
  }
  const askUnit = input?.offerId !== undefined || input?.variantId !== undefined;
  const offerId =
    askUnit && typeof input.offerId === 'string' ? parseId<'Offer'>(input.offerId) : null;
  const variantId =
    askUnit && typeof input.variantId === 'string' ? parseId<'Variant'>(input.variantId) : null;
  if (askUnit && (offerId === null || !offerId.ok)) issues.push({ path: 'offerId', code: 'value' });
  if (askUnit && (variantId === null || !variantId.ok)) {
    issues.push({ path: 'variantId', code: 'value' });
  }
  if (issues.length > 0 || price === null || !price.ok) {
    return err({ code: 'validation.failed', fields: issues });
  }

  // The seller's own sell unit first: someone else's Offer, an unknown one and an unreadable
  // catalogue are one answer, before any rate or money is read for it.
  const unit =
    askUnit && offerId !== null && offerId.ok && variantId !== null && variantId.ok
      ? { offerId: offerId.value, variantId: variantId.value }
      : null;
  const ownProduct =
    unit === null
      ? null
      : await deps.sellerCatalogue.productOfSellUnit(
          context,
          seller.sellerId,
          unit.offerId,
          unit.variantId,
        );
  if (unit !== null && ownProduct === null) return err({ code: 'promotions.not-found' });

  // The line's own tax rate, read on the server (never from the request): the Offer's category
  // under the strategy in force, or the rate of a line in no category when no Offer was named.
  const tax = await deps.sellerCommission.lineTaxRate(context, unit?.offerId ?? null);
  if (tax === null) return err({ code: 'promotions.unavailable' });

  // The seller's own commission on the full price: the order commission that limits what the
  // platform may pay of a discount (the engine's rule), and the check that a rate is readable.
  const gross = await deps.sellerCommission.commissionOn(
    context,
    price.value,
    settings.pricesIncludeTax,
    tax.rateBps,
    unit?.offerId ?? null,
  );
  if (gross === null) return err({ code: 'promotions.unavailable' });

  // The discount and who pays it.
  let split: { discount: bigint; sellerFunded: bigint; platformFunded: bigint };
  if (promotionId !== null && promotionId.ok) {
    const campaignId = promotionId.value;
    const found = await deps.unitOfWork.run<{ record: PromotionRecord } | null, PromotionsFailure>(
      context.market,
      async () => {
        const open = await deps.promotions.listOpenCampaigns(
          context.market,
          deps.clock.now(),
          seller.sellerId,
          campaignId,
        );
        const record = open[0];
        if (record === undefined) return ok(null);
        return ok({ record });
      },
      { readOnly: true },
    );
    if (!found.ok) return found;
    if (found.value === null) return err({ code: 'promotions.not-found' });
    // The platform budget and its spend are not the seller's to learn: the preview calculates
    // as if the campaign had no budget, so a very large price cannot reveal what is left of it.
    const record: PromotionRecord = { ...found.value.record, budgetMinor: null };
    // The real calculation, on a cart of one unit of this seller: its caps, its budget, the
    // seller share limit and the commission limit are the ones a real order meets. A campaign
    // that would not apply (platform money before the tax ruling, a minimum spend the price does
    // not reach) gives no discount, as it would at checkout.
    // The product asked about gets the discount only when the campaign is for it; with a price
    // alone it is a stand-in for one the campaign is for.
    const productId = ownProduct ?? record.productIds[0] ?? deps.ids.next<'Product'>();
    const goods =
      ownProduct === null
        ? factsInside(record, [productId])
        : await readGoodsFacts(deps, context, [productId], [record]);
    const promotions = promotionsForCart({
      records: [record],
      usage: new Map(),
      optIns: new Map([[record.id, [seller.sellerId]]]),
      settings,
      firstOrder: null,
      thresholds: new Map(),
      zones: [],
      testMode: record.testMode,
      goods,
    });
    const calculated = calculateDiscounts({
      currency: settings.currency,
      lines: [
        {
          id: 'preview',
          sellerId: seller.sellerId,
          productId,
          unitPrice: price.value,
          quantity: 1,
        },
      ],
      shipping: [],
      promotions,
      code: null,
      isFirstOrder: false,
      customer: null,
      orderCommission: gross.commission,
      rules: { lineDiscountCapBps: settings.lineDiscountCapBps },
    });
    if (!calculated.ok) return err({ code: 'promotions.unavailable' });
    const totals = calculated.value.totals;
    split = {
      discount: totals.goodsDiscount,
      sellerFunded: totals.sellerShare,
      platformFunded: totals.platformShare,
    };
  } else {
    split = ownSaleSplit(price.value, input.discountBps as number);
  }

  // The commission is on the price after the seller-funded part (plan decision 2).
  const commission =
    split.sellerFunded === 0n
      ? gross
      : await deps.sellerCommission.commissionOn(
          context,
          price.value - split.sellerFunded,
          settings.pricesIncludeTax,
          tax.rateBps,
          unit?.offerId ?? null,
        );
  if (commission === null) return err({ code: 'promotions.unavailable' });

  // The was-price verdict, only for the seller's own sell unit (checked above).
  let wasPrice: { readonly eligible: boolean } | null = null;
  if (unit !== null) {
    // The product is not named here, so every sale of the seller counts: never a yes too many.
    const [eligible = false] = await soldLongEnoughAt(deps, context, [
      {
        unit: { ...unit, sellerId: seller.sellerId, productId: null },
        price: { amount: price.value, currency: settings.currency },
      },
    ]);
    wasPrice = { eligible };
  }

  return ok({
    currency: settings.currency,
    price: price.value,
    discount: split.discount,
    sellerFunded: split.sellerFunded,
    platformFunded: split.platformFunded,
    shopperPays: price.value - split.discount,
    commissionRateBps: commission.rateBps,
    taxRateBps: tax.rateBps,
    taxRateEstimated: tax.estimated,
    commissionBase: commission.commissionBase,
    commission: commission.commission,
    commissionTaxRateBps: commission.commissionTaxRateBps,
    commissionTaxIncluded: commission.commissionTaxIncluded,
    commissionTax: commission.commissionTax,
    sellerGets: commission.commissionBase - commission.commission - commission.commissionTax,
    sellerReceives: commission.sellerReceives,
    sellerReceivesWithout: gross.sellerReceives,
    wasPrice,
  });
}
