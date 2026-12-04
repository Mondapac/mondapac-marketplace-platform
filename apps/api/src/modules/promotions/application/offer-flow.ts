import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { OfferAudience, OfferRef, PublicOffer } from '../contracts/promotions.facade';
import { budgetUsedUp } from '../domain/display-status';
import type { PromotionRecord } from '../domain/promotion';
import type { PromotionsFailure } from './failures';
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
      const audience = audienceOfRecord(record);
      if (audience === null) return ok(null);
      const usage = (await deps.promotions.usageOf(context.market, [record.id])).get(record.id);
      const started = record.startsAt.epochMilliseconds <= now.epochMilliseconds;
      const open =
        record.endsAt === null || record.endsAt.epochMilliseconds > now.epochMilliseconds;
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
      return ok({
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
      });
    },
    { readOnly: true },
  );
  return read;
}

export type { OfferRef };
