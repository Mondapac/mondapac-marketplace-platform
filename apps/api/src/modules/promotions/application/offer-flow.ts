import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { OfferAudience, OfferRef, PublicOffer } from '../contracts/promotions.facade';
import { budgetUsedUp } from '../domain/display-status';
import type { PromotionRecord } from '../domain/promotion';
import type { PromotionsFailure } from './failures';
import type { UsageRecord } from './ports/promotion.repository';
import { activeSettings } from './market-switch';
import type { PromotionsDependencies } from './promotions-dependencies';
import { effectiveFirstOrder } from './admin-settings-flow';

// What a public page may be told about an offer. A seller's own promotion is never advertised by
// the platform; only the plain discounts a buyer can understand in a line are: the first-order
// discount, a cart discount, a co-funded campaign, a flash sale, and the returning-customer
// segment. The facts are read here, on the server, so a page never states them itself.

const LINKABLE = new Set(['CART_DISCOUNT', 'CO_FUNDED_CAMPAIGN', 'FLASH_SALE', 'CUSTOMER_GROUP']);

function audienceOfRecord(record: PromotionRecord): {
  readonly audience: OfferAudience;
  readonly days: number | null;
} | null {
  if (record.type !== 'CUSTOMER_GROUP') return { audience: 'everyone', days: null };
  if (record.segmentKind === 'RETURNING_CUSTOMER' && record.segmentMinDays !== null) {
    return { audience: 'returning', days: record.segmentMinDays };
  }
  return null;
}

export async function describeOffer(
  deps: PromotionsDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<PublicOffer | null, PromotionsFailure>> {
  const raw = input as { kind?: unknown; id?: unknown } | null;
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<PublicOffer | null, PromotionsFailure>(
    context.market,
    async () => {
      if (raw?.kind === 'first-order') {
        const found = await effectiveFirstOrder(deps, context, settings);
        const first = found.settings;
        if (first === null || !first.enabled) return ok(null);
        return ok({
          ref: { kind: 'first-order' },
          reward:
            first.kind === 'PERCENT'
              ? { kind: 'percent', bps: first.percentBps ?? 0 }
              : { kind: 'fixed', amount: money(first.amountMinor ?? 0n, settings.currency) },
          cap: first.capMinor === null ? null : money(first.capMinor, settings.currency),
          minSpend: first.minSpendMinor > 0n ? money(first.minSpendMinor, settings.currency) : null,
          startsAt: null,
          endsAt: null,
          audience: 'first-order',
          returningMinDays: null,
          oncePerCustomer: true,
          limitedAreas: false,
          limitedItems: false,
          timeZone: settings.timeZone,
          // The first-order discount is the platform's money: real orders only once the tax
          // ruling is confirmed (the quote applies the same rule).
          live: settings.rules.gstRulingConfirmed,
        });
      }
      if (raw?.kind !== 'promotion') {
        return err({
          code: 'validation.failed',
          fields: [{ path: 'kind', code: 'value' }],
        } as const);
      }
      const id = parseId<'Promotion'>(raw.id as string);
      if (!id.ok) {
        return err({ code: 'validation.failed', fields: [{ path: 'id', code: 'value' }] } as const);
      }
      const record = await deps.promotions.find(context.market, id.value);
      if (record === null) return ok(null);
      if (record.ownerSellerId !== null || !LINKABLE.has(record.type)) return ok(null);
      if (record.currency !== settings.currency) return ok(null);
      const usage = (await deps.promotions.usageOf(context.market, [record.id])).get(record.id);
      return ok(publicOfferOf(record, usage, settings, now));
    },
    { readOnly: true },
  );
  return read;
}

type Usage = UsageRecord | undefined;
type OfferSettings = Extract<
  Awaited<ReturnType<typeof activeSettings>>,
  { readonly ok: true }
>['value'];

/**
 * The public facts of one platform promotion, or null when it may not be advertised: a seller's
 * own, a type that is not a plain discount, another currency, or an audience a buyer cannot be
 * told in a line.
 */
function publicOfferOf(
  record: PromotionRecord,
  usage: Usage,
  settings: OfferSettings,
  now: Temporal.Instant,
): PublicOffer | null {
  if (record.ownerSellerId !== null || !LINKABLE.has(record.type)) return null;
  if (record.currency !== settings.currency) return null;
  const audience = audienceOfRecord(record);
  if (audience === null) return null;
  const started = record.startsAt.epochMilliseconds <= now.epochMilliseconds;
  const open = record.endsAt === null || record.endsAt.epochMilliseconds > now.epochMilliseconds;
  const used = usage?.usesCount ?? 0;
  const live =
    record.status === 'ACTIVE' &&
    started &&
    open &&
    !record.testMode &&
    (record.funding === 'SELLER' || settings.rules.gstRulingConfirmed) &&
    (record.maxTotalUses === null || used < record.maxTotalUses) &&
    !budgetUsedUp({
      type: record.type,
      budgetMinor: record.budgetMinor,
      spentMinor: usage?.spentMinor ?? 0n,
    });
  const reward = record.reward;
  return {
    ref: { kind: 'promotion', id: record.id },
    reward:
      reward.kind === 'PERCENT'
        ? { kind: 'percent', bps: reward.bps }
        : { kind: 'fixed', amount: money(reward.amount, record.currency) },
    cap: record.capMinor === null ? null : money(record.capMinor, record.currency),
    minSpend:
      record.minSpendMinor === null || record.minSpendMinor === 0n
        ? null
        : money(record.minSpendMinor, record.currency),
    startsAt: record.startsAt,
    endsAt: record.endsAt,
    audience: audience.audience,
    returningMinDays: audience.days,
    oncePerCustomer: record.maxUsesPerCustomer === 1,
    limitedAreas: record.zones.length > 0,
    // Aimed at chosen products or sellers, or a campaign sellers opt in to: not store-wide.
    limitedItems:
      record.productIds.length > 0 ||
      record.sellerIds.length > 0 ||
      record.type === 'CO_FUNDED_CAMPAIGN',
    timeZone: settings.timeZone,
    live,
  };
}

/** The most offers {@link listPublicOffers} answers. */
export const MAX_PUBLIC_OFFERS = 6;

/**
 * The live automatic offers a buyer may be told about (buyer assistant stage 4): the platform's
 * plain discounts that need no code and that a customer can use now, newest end first, at most
 * {@link MAX_PUBLIC_OFFERS}. With `sellerId`, only those that can apply to that store's products:
 * no seller target, or the store among the targets (a co-funded campaign only if it opted in is
 * left out: its sellers are not known here, so it is never promised). A seller's own promotions
 * are never advertised by the platform. Never a code, a budget or a funding split.
 */
const idOf = (offer: PublicOffer): string => (offer.ref.kind === 'promotion' ? offer.ref.id : '');

export async function listPublicOffers(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly sellerId?: unknown },
): Promise<Result<readonly PublicOffer[], PromotionsFailure>> {
  let sellerId: Id<'Seller'> | null = null;
  if (input?.sellerId !== undefined && input.sellerId !== null) {
    const parsed = parseId<'Seller'>(input.sellerId as string);
    if (!parsed.ok) {
      return err({
        code: 'validation.failed',
        fields: [{ path: 'sellerId', code: 'value' }],
      } as const);
    }
    sellerId = parsed.value;
  }
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const now = deps.clock.now();
  return deps.unitOfWork.run<readonly PublicOffer[], PromotionsFailure>(
    context.market,
    async () => {
      const records = (
        await deps.promotions.listLiveOfTypes(context.market, now, [
          ...LINKABLE,
        ] as PromotionRecord['type'][])
      ).filter(
        (record) =>
          record.code === null &&
          (sellerId === null ||
            (record.type !== 'CO_FUNDED_CAMPAIGN' &&
              (record.sellerIds.length === 0 || record.sellerIds.includes(sellerId)))),
      );
      const usage = await deps.promotions.usageOf(
        context.market,
        records.map((record) => record.id),
      );
      const offers = records
        .map((record) => publicOfferOf(record, usage.get(record.id), settings, now))
        .filter((offer): offer is PublicOffer => offer !== null && offer.live)
        .sort(
          (a, b) =>
            (a.endsAt?.epochMilliseconds ?? Number.MAX_SAFE_INTEGER) -
              (b.endsAt?.epochMilliseconds ?? Number.MAX_SAFE_INTEGER) ||
            // Same end: the id decides, so the six shown never change between two reads.
            idOf(a).localeCompare(idOf(b)),
        );
      return ok(offers.slice(0, MAX_PUBLIC_OFFERS));
    },
    { readOnly: true },
  );
}

export type { OfferRef };
