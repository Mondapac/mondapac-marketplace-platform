import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  OfferAudience,
  OfferHold,
  OfferRef,
  PublicOffer,
  SiteOfferPage,
  SiteOfferStanding,
} from '../contracts/promotions.facade';
import type { FirstOrderSettings, PromotionsSettings } from './ports/promotions-policy';
import { budgetUsedUp } from '../domain/display-status';
import { hasGoodsTarget } from '../domain/goods-target';
import { type PromotionRecord, taxAllows, taxAllowsPromotion } from '../domain/promotion';
import { budgetMonthOf } from '../domain/redemption';
import { isOpenAt } from '../domain/promotion-hours';
import type { PromotionsFailure } from './failures';
import type { UsageRecord } from './ports/promotion.repository';
import { activeSettings, settingsInForce, switchOf, withOpenTopics } from './market-switch';
import type { PromotionsDependencies } from './promotions-dependencies';
import { effectiveFirstOrder } from './admin-settings-flow';

// What a public page may be told about an offer. A seller's own promotion is never advertised by
// the platform; only the plain discounts a buyer can understand in a line are: the first-order
// discount, a cart discount, a co-funded campaign, a flash sale, and the returning-customer
// segment. The facts are read here, on the server, so a page never states them itself.

const LINKABLE: ReadonlySet<PromotionRecord['type']> = new Set([
  'CART_DISCOUNT',
  'CO_FUNDED_CAMPAIGN',
  'FLASH_SALE',
  'CUSTOMER_GROUP',
]);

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
        const offer = firstOrderOffer(first, settings);
        return ok(
          offer.live && !(await firstOrderBudgetLeft(deps, context, first, settings))
            ? { ...offer, live: false }
            : offer,
        );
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
      // A discount code is never advertised.
      if (record.code !== null) return ok(null);
      if (record.currency !== settings.currency) return ok(null);
      const usage = (await deps.promotions.usageOf(context.market, [record.id])).get(record.id);
      return ok(publicOfferOf(record, usage, settings, now));
    },
    { readOnly: true },
  );
  return read;
}

/**
 * Whether what is left of this month's budget pays all that a page promises of the first-order
 * discount: an order takes no more than the rest. Call it inside a unit.
 */
export async function firstOrderBudgetLeft(
  deps: PromotionsDependencies,
  context: CallContext,
  first: FirstOrderSettings,
  settings: PromotionsSettings,
): Promise<boolean> {
  const month = budgetMonthOf(deps.clock.now(), settings.timeZone);
  const spent = await deps.redemptions.firstOrderSpent(context.market, month);
  return first.monthlyBudgetMinor - spent >= promisedMinor(first);
}

/** The most a page promises one customer; of a percentage without a cap only that it is something. */
const promisedMinor = (first: FirstOrderSettings): bigint =>
  first.kind === 'PERCENT' ? (first.capMinor ?? 1n) : (first.amountMinor ?? 0n);

/** The public facts of the Market's first-order discount (its settings, whether on or off). */
export function firstOrderOffer(
  first: FirstOrderSettings,
  settings: PromotionsSettings,
): PublicOffer {
  return {
    ref: { kind: 'first-order' },
    reward:
      first.kind === 'PERCENT'
        ? { kind: 'percent', bps: Math.min(first.percentBps ?? 0, settings.lineDiscountCapBps) }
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
    // The first-order discount is the platform's money: real orders only once the tax ruling is
    // confirmed (the quote applies the same rule).
    live: first.enabled && taxAllows(settings.rules, 'platform-discounts'),
  };
}

type Usage = UsageRecord | undefined;
type OfferSettings = Extract<
  Awaited<ReturnType<typeof activeSettings>>,
  { readonly ok: true }
>['value'];

/**
 * The most of a line the cart lets a platform promotion take: the cap of all discounts and, for a
 * co-funded one, where the seller's part reaches the seller's maximum.
 */
function shareCapOf(record: PromotionRecord, settings: OfferSettings): number {
  const sellerPart = 10_000 - (record.platformSplitBps ?? 0);
  if (record.funding !== 'CO_FUNDED' || sellerPart === 0) return settings.lineDiscountCapBps;
  const seller = Math.floor((settings.rules.sellerMaxDiscountBps * 10_000) / sellerPart);
  return Math.min(settings.lineDiscountCapBps, seller);
}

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
    isOpenAt(record.hours, now) &&
    !record.testMode &&
    (record.funding === 'SELLER' || taxAllowsPromotion(settings.rules, record)) &&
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
        ? { kind: 'percent', bps: Math.min(reward.bps, shareCapOf(record, settings)) }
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
    // Aimed at chosen goods or sellers, or a campaign sellers opt in to: not store-wide.
    limitedItems:
      hasGoodsTarget(record) || record.sellerIds.length > 0 || record.type === 'CO_FUNDED_CAMPAIGN',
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

/** The most offers one {@link describeSiteOffers} read takes. */
export const MAX_SITE_OFFERS = 50;

/** The key of an offer in a {@link describeSiteOffers} answer. */
export const siteOfferKey = (ref: OfferRef): string =>
  ref.kind === 'first-order' ? 'first-order' : ref.id;

/**
 * One platform promotion as a page that advertises it must know it, or null when it may not be
 * advertised at all. A page is shown to everyone: nothing that needs a code, and a test promotion
 * only when asked for, held by `test-mode`. The window is the caller's to compare with its clock.
 */
function standingOf(
  record: PromotionRecord,
  usage: Usage,
  ask: {
    readonly settings: OfferSettings;
    readonly off: boolean;
    readonly now: Temporal.Instant;
    readonly includeTest: boolean;
  },
): SiteOfferStanding | null {
  if (record.code !== null || (record.testMode && !ask.includeTest)) return null;
  const offer = publicOfferOf(record, usage, ask.settings, ask.now);
  if (offer === null) return null;
  const base = { ref: offer.ref, name: record.name, offer };
  const held = (by: OfferHold): SiteOfferStanding => ({ ...base, standing: 'held', heldBy: by });
  const spent =
    (record.maxTotalUses !== null && (usage?.usesCount ?? 0) >= record.maxTotalUses) ||
    budgetUsedUp({
      type: record.type,
      budgetMinor: record.budgetMinor,
      spentMinor: usage?.spentMinor ?? 0n,
    });
  if (record.status === 'REJECTED' || spent) return { ...base, standing: 'ended', heldBy: null };
  if (ask.off) return held('promotions-off');
  if (record.status === 'PAUSED') return held('paused');
  if (record.status === 'PENDING_APPROVAL') return held('pending-approval');
  if (record.testMode) return held('test-mode');
  if (record.funding !== 'SELLER' && !taxAllowsPromotion(ask.settings.rules, record)) {
    return held('tax-ruling');
  }
  if (!isOpenAt(record.hours, ask.now)) return held('outside-hours');
  return { ...base, standing: 'open', heldBy: null };
}

/** Promotions read for one answer of the popup editor's picker; a search by name reaches the rest. */
export const ADVERTISABLE_READ = 100;
const SEARCH_MAX = 120;

/**
 * The platform promotions a popup may be linked to, newest first (popup upgrade PR 2.2): the kinds
 * a buyer can be told in a line, without a code, and not over. Test ones are listed as held, so the
 * editor can say why they are not shown. With promotions switched off there is nothing to pick.
 */
export async function listAdvertisableOffers(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly text?: unknown },
): Promise<Result<SiteOfferPage, PromotionsFailure>> {
  const raw = input?.text ?? null;
  const text = typeof raw === 'string' ? raw.trim() : raw;
  if (text !== null && (typeof text !== 'string' || Array.from(text).length > SEARCH_MAX)) {
    return err({ code: 'validation.failed', fields: [{ path: 'text', code: 'value' }] } as const);
  }
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const now = deps.clock.now();
  return deps.unitOfWork.run<SiteOfferPage, PromotionsFailure>(
    context.market,
    async () => {
      const { records, total } = await deps.promotions.search(
        context.market,
        {
          text: text === '' ? null : text,
          types: [...LINKABLE],
          owner: 'PLATFORM',
          funding: null,
          criterion: null,
          reviewPromotionIds: [],
          hideBudget: true,
          sort: 'CREATED',
          descending: true,
          offset: 0,
          limit: ADVERTISABLE_READ,
        },
        now,
      );
      const usage =
        records.length === 0
          ? new Map<Id<'Promotion'>, UsageRecord>()
          : await deps.promotions.usageOf(
              context.market,
              records.map((record) => record.id),
            );
      const offers = records
        .filter(
          (record) =>
            record.endsAt === null || record.endsAt.epochMilliseconds > now.epochMilliseconds,
        )
        .map((record) =>
          standingOf(record, usage.get(record.id), {
            settings,
            off: false,
            now,
            includeTest: true,
          }),
        )
        .filter(
          (standing): standing is SiteOfferStanding =>
            standing !== null && standing.standing !== 'ended',
        );
      return ok({ offers, more: total > records.length });
    },
    { readOnly: true },
  );
}

/**
 * The offers buyer-site slides follow (slider PR 1.5), in one read-only unit. What may be
 * advertised is what the popup may advertise, less any promotion that needs a code or is a test one:
 * a slide is shown to every buyer, so its offer must apply without anything typed. With the
 * Market's promotions switched off every offer is `held`, never missing, so the panel can say why.
 */
export async function describeSiteOffers(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly refs?: unknown; readonly includeTest?: boolean },
): Promise<Result<ReadonlyMap<string, SiteOfferStanding>, PromotionsFailure>> {
  const raw = Array.isArray(input?.refs) ? (input.refs as unknown[]) : null;
  if (raw === null || raw.length > MAX_SITE_OFFERS) {
    return err({ code: 'validation.failed', fields: [{ path: 'refs', code: 'value' }] } as const);
  }
  const ids: Id<'Promotion'>[] = [];
  let firstOrder = false;
  for (const [index, ref] of raw.entries()) {
    const entry = ref as { kind?: unknown; id?: unknown } | null;
    if (entry?.kind === 'first-order') {
      firstOrder = true;
      continue;
    }
    const id = entry?.kind === 'promotion' ? parseId<'Promotion'>(entry.id as string) : null;
    if (id === null || !id.ok) {
      return err({
        code: 'validation.failed',
        fields: [{ path: `refs[${index}]`, code: 'value' }],
      } as const);
    }
    ids.push(id.value);
  }
  // An offer that is held says its facts too, so the limits are needed also with promotions off.
  const limits = await settingsInForce(deps, context);
  if (limits === null) return err({ code: 'promotions.unavailable' });
  const state = await switchOf(deps, context);
  if (state === 'unavailable') return err({ code: 'promotions.unavailable' });
  const off = state === 'off';
  // Off, everything is held for that alone, so the tax answers are not looked at. Unreadable, the
  // platform pays nothing.
  const settings = off ? limits : ((await withOpenTopics(deps, context, limits)) ?? limits);
  const now = deps.clock.now();
  return deps.unitOfWork.run<ReadonlyMap<string, SiteOfferStanding>, PromotionsFailure>(
    context.market,
    async () => {
      const answer = new Map<string, SiteOfferStanding>();
      const held = (standing: Omit<SiteOfferStanding, 'standing' | 'heldBy'>, by: OfferHold) =>
        answer.set(siteOfferKey(standing.ref), { ...standing, standing: 'held', heldBy: by });
      if (firstOrder) {
        const first = (await effectiveFirstOrder(deps, context, settings)).settings;
        const ref = { kind: 'first-order' } as const;
        const facts = first === null ? null : firstOrderOffer(first, settings);
        const name = 'First order discount';
        if (off) held({ ref, name, offer: facts }, 'promotions-off');
        else if (first === null || !first.enabled)
          held({ ref, name, offer: facts }, 'first-order-off');
        else if (!taxAllows(settings.rules, 'platform-discounts'))
          held({ ref, name, offer: facts }, 'tax-ruling');
        else if (first.monthlyBudgetMinor < promisedMinor(first))
          held({ ref, name, offer: facts }, 'budget-too-small');
        else if (!(await firstOrderBudgetLeft(deps, context, first, settings)))
          held({ ref, name, offer: facts }, 'budget-used-up');
        else answer.set('first-order', { ref, name, offer: facts, standing: 'open', heldBy: null });
      }
      const unique = [...new Set(ids)];
      const records =
        unique.length === 0 ? [] : await deps.promotions.findMany(context.market, unique);
      const usage =
        records.length === 0
          ? new Map<Id<'Promotion'>, UsageRecord>()
          : await deps.promotions.usageOf(
              context.market,
              records.map((record) => record.id),
            );
      for (const record of records) {
        const standing = standingOf(record, usage.get(record.id), {
          settings,
          off,
          now,
          includeTest: input?.includeTest === true,
        });
        if (standing !== null) answer.set(record.id, standing);
      }
      return ok(answer);
    },
    { readOnly: true },
  );
}
