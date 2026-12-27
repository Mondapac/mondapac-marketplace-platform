import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { MAX_WAS_PRICE_ASKS } from '../contracts/promotions.facade';
import { displayStatusOf } from '../domain/display-status';
import { isCreditType, PROMOTION_STATUSES, type PromotionRecord } from '../domain/promotion';
import type { ReviewRejection } from '../domain/review-rejection';
import { adminAccountId, sellerCaller } from './caller';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import type { PromotionFilter, UsageRecord } from './ports/promotion.repository';
import type { PromotionListDependencies, PromotionsDependencies } from './promotions-dependencies';
import { soldLongEnoughAt, type WasPriceQuestion } from './was-price-flow';
import {
  ownViewOf,
  promotionViewOf,
  usageViewOf,
  type OwnPromotionView,
  type PromotionDetailView,
  type PromotionUsageView,
  type PromotionView,
} from './views';

// The reads of promotions. The Viewer's list carries usage counts only; the admin's carries
// terms, budget and the money used; a seller sees its own promotions with its own money.

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

interface ListInput {
  readonly status?: unknown;
  readonly limit?: unknown;
}

function filterOf(
  input: ListInput,
): Result<Omit<PromotionFilter, 'ownerSellerId'>, PromotionsFailure> {
  const fields: { path: string; code: string }[] = [];
  let status: PromotionFilter['status'];
  if (input?.status !== undefined) {
    if (
      typeof input.status === 'string' &&
      (PROMOTION_STATUSES as readonly string[]).includes(input.status)
    ) {
      status = input.status as PromotionFilter['status'];
    } else {
      fields.push({ path: 'status', code: 'value' });
    }
  }
  let limit = DEFAULT_LIMIT;
  if (input?.limit !== undefined) {
    if (
      typeof input.limit !== 'number' ||
      !Number.isInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > MAX_LIMIT
    ) {
      fields.push({ path: 'limit', code: 'value' });
    } else {
      limit = input.limit;
    }
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok(status === undefined ? { limit } : { status, limit });
}

/**
 * The usage of the wallet-credit promotions comes from their credits, not from the discount
 * counters: the money reserved or paid is the platform's spend, and a use is a rewarded referral
 * or a credit. Called inside the read unit.
 */
export async function usageWithCredits(
  deps: PromotionsDependencies,
  context: CallContext,
  records: readonly PromotionRecord[],
  usage: ReadonlyMap<Id<'Promotion'>, UsageRecord>,
): Promise<ReadonlyMap<Id<'Promotion'>, UsageRecord>> {
  const merged = new Map(usage);
  for (const record of records) {
    if (!isCreditType(record.type)) continue;
    const spent = await deps.credits.reservedTotal(context.market, record.id);
    const uses =
      record.type === 'REFERRAL'
        ? await deps.referrals.countByPromotion(context.market, record.id, 'QUALIFIED')
        : await deps.credits.countLive(context.market, record.id);
    merged.set(record.id, {
      usesCount: uses,
      spentMinor: spent,
      sellerShareMinor: 0n,
      platformShareMinor: spent,
    });
  }
  return merged;
}

async function listWith<V>(
  deps: PromotionsDependencies,
  context: CallContext,
  input: ListInput,
  scope: { readonly ownerSellerId?: PromotionFilter['ownerSellerId'] },
  view: (
    record: PromotionRecord,
    usage: UsageRecord | undefined,
    rejection: ReviewRejection | null,
  ) => V,
): Promise<Result<readonly V[], PromotionsFailure>> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const filter = filterOf(input);
  if (!filter.ok) return filter;
  return deps.unitOfWork.run<readonly V[], PromotionsFailure>(
    context.market,
    async () => {
      const records = await deps.promotions.list(context.market, { ...filter.value, ...scope });
      const usage = await usageWithCredits(
        deps,
        context,
        records,
        await deps.promotions.usageOf(
          context.market,
          records.map((record) => record.id),
        ),
      );
      const rejections = await deps.reviews.rejectionsOf(
        context.market,
        records.filter((record) => record.status === 'REJECTED').map((record) => record.id),
      );
      return ok(
        records.map((record) =>
          view(record, usage.get(record.id), rejections.get(record.id) ?? null),
        ),
      );
    },
    { readOnly: true },
  );
}

/** `promotions.promotion.view`: the list with usage counts only. */
export async function listUsage(
  deps: PromotionsDependencies,
  context: CallContext,
  input: ListInput,
): Promise<Result<readonly PromotionUsageView[], PromotionsFailure>> {
  return listWith(deps, context, input, {}, usageViewOf);
}

/** `promotions.promotion.manage`: the list with terms, budget and the money used. */
export async function listFull(
  deps: PromotionsDependencies,
  context: CallContext,
  input: ListInput,
): Promise<Result<readonly PromotionView[], PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  return listWith(deps, context, input, {}, promotionViewOf);
}

export async function listOwn(
  deps: PromotionsDependencies,
  context: CallContext,
  input: ListInput,
): Promise<Result<readonly OwnPromotionView[], PromotionsFailure>> {
  const seller = sellerCaller(context);
  if (seller === null) return err({ code: 'access.denied' });
  return listWith(deps, context, input, { ownerSellerId: seller.sellerId }, ownViewOf);
}

export async function viewOne(
  deps: PromotionListDependencies,
  context: CallContext,
  input: { readonly promotionId?: unknown },
): Promise<Result<PromotionDetailView, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const id =
    typeof input?.promotionId === 'string' ? parseId<'Promotion'>(input.promotionId) : null;
  if (id === null || !id.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'promotionId', code: 'value' }] });
  }
  const now = deps.clock.now();
  let requestedBy: Id<'Account'> | null = null;
  const read = await deps.unitOfWork.run<Omit<PromotionDetailView, 'seller'>, PromotionsFailure>(
    context.market,
    async () => {
      const record = await deps.promotions.find(context.market, id.value);
      if (record === null) return err({ code: 'promotions.not-found' });
      const usage = await usageWithCredits(
        deps,
        context,
        [record],
        await deps.promotions.usageOf(context.market, [record.id]),
      );
      const view = promotionViewOf(record, usage.get(record.id));
      const open = await deps.reviews.openOf(context.market, [record.id]);
      const rejections = await deps.reviews.rejectionsOf(context.market, [record.id]);
      const waiting = await deps.promotionApprovals.openOf(context.market, record.id);
      requestedBy = waiting?.requestedBy ?? null;
      return ok({
        ...view,
        openReviewId: open.get(record.id) ?? null,
        rejection: rejections.get(record.id) ?? null,
        openApproval:
          waiting === null
            ? null
            : {
                id: waiting.id,
                worthMinor: waiting.worthMinor,
                limitMinor: waiting.limitMinor,
                togetherMinor: waiting.togetherMinor,
                togetherLimitMinor: waiting.togetherLimitMinor,
                raisedBudgetMinor: waiting.raisedBudgetMinor,
                requestedAt: waiting.requestedAt,
                requestedByLabel: null,
                isOwnRequest: (
                  await deps.promotionApprovals.requestersSinceApproval(context.market, record.id)
                ).includes(adminId),
              },
        displayStatus: displayStatusOf({ ...record, spentMinor: view.usage.spentMinor }, now),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  // Names come after the unit closes; one that cannot be read is null, never a refusal.
  const sellerId = read.value.ownerSellerId;
  if (sellerId === null) {
    const { openApproval } = read.value;
    if (openApproval === null || requestedBy === null) return ok({ ...read.value, seller: null });
    const labels = await deps.actors.labelsOf(context, [requestedBy]).catch(() => null);
    const requestedByLabel = labels?.get(requestedBy)?.displayName ?? null;
    return ok({
      ...read.value,
      seller: null,
      openApproval: { ...openApproval, requestedByLabel },
    });
  }
  const names = await deps.sellerNames.storeNames(context, [sellerId]);
  return ok({
    ...read.value,
    seller: {
      id: sellerId,
      storeName: names === 'unavailable' ? null : (names.get(sellerId) ?? null),
    },
  });
}

/**
 * For each ask, in their order, whether the priced unit (an Offer's Variant) may show a
 * struck-through earlier price (the was-price rule): decided from the unit's price history less the
 * days it was on sale, never from what a seller types. Unknown history is "not eligible".
 */
export async function checkWasPrice(
  deps: PromotionsDependencies,
  context: CallContext,
  asks: readonly WasPriceAskInput[],
): Promise<Result<readonly boolean[], PromotionsFailure>> {
  if (!Array.isArray(asks) || asks.length > MAX_WAS_PRICE_ASKS) {
    return err({ code: 'validation.failed', fields: [{ path: 'asks', code: 'size' }] });
  }
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const refused = (path: string) =>
    err<PromotionsFailure>({ code: 'validation.failed', fields: [{ path, code: 'value' }] });
  const questions: WasPriceQuestion[] = [];
  const asked: number[] = [];
  for (const [index, { price, ...ids }] of (asks as readonly WasPriceAskInput[]).entries()) {
    const offerId = parseId<'Offer'>(ids.offerId);
    if (!offerId.ok) return refused('offerId');
    const variantId = parseId<'Variant'>(ids.variantId);
    if (!variantId.ok) return refused('variantId');
    const sellerId = parseId<'Seller'>(ids.sellerId);
    if (!sellerId.ok) return refused('sellerId');
    const productId = parseId<'Product'>(ids.productId);
    if (!productId.ok) return refused('productId');
    // A price that cannot be an earlier price is a no for this ask only, not for the whole list.
    if (price.currency !== settings.currency || price.amountMinor < 1n) continue;
    asked.push(index);
    questions.push({
      unit: {
        offerId: offerId.value,
        variantId: variantId.value,
        sellerId: sellerId.value,
        productId: productId.value,
      },
      price: { amount: price.amountMinor, currency: price.currency },
    });
  }
  const allowed = await soldLongEnoughAt(deps, context, settings, questions);
  const eligible = asks.map(() => false);
  asked.forEach((index, at) => (eligible[index] = allowed[at] === true));
  return ok(eligible);
}

/** One was-price question as the facade hands it over, not yet checked. */
export interface WasPriceAskInput {
  readonly offerId: string;
  readonly variantId: string;
  readonly sellerId: string;
  readonly productId: string;
  readonly price: { readonly amountMinor: bigint; readonly currency: string };
}
