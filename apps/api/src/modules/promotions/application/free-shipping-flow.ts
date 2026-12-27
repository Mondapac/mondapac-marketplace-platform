import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import type { FreeDeliveryTerms } from '../contracts/promotions.facade';
import type { PromotionsFailure } from './failures';
import { effectiveFreeDelivery, type FreeDeliverySettings } from './free-delivery-flow';
import { activeSettings } from './market-switch';
import type { ShippingThresholdRecord } from './ports/settings.repository';
import type { PromotionsDependencies } from './promotions-dependencies';
import { taxAllows } from '../domain/promotion';

// What a buyer may be told about free delivery: the goods amount at which deliveries are free. In
// the whole-cart mode it is the zone's number (the admin's per-zone number, or the Market default)
// against the whole order; in the per-seller mode it is each seller's own number (or the mode's
// default) against that seller's goods. They are the same numbers the quote's free-shipping offer
// uses, and they are given only where the quote would give the discount: promotions on, free
// delivery switched on, and the
// platform's money allowed (the topic `platform-free-delivery` open; a real order is never a test order). A page
// never states or computes them. The checkout quote never runs in test mode (ordering always asks
// with testMode false), so the test-mode allowance of the quote engine does not apply to a real
// cart: before the ruling is confirmed the card is hidden, exactly where the quote would give no
// discount. A threshold of zero means every order is free in the quote; there is no amount to
// work towards, so it is answered as no threshold.

const ZONE = /^[A-Za-z0-9_-]{1,64}$/;
/** The most sellers one ask may name (a cart's sellers; far above any real cart). */
const MAX_SELLERS = 100;

/** The zone's free-delivery terms, or null when delivery is not free over any amount there. */
export async function viewFreeShippingThreshold(
  deps: PromotionsDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<FreeDeliveryTerms | null, PromotionsFailure>> {
  const asked = input as { zoneCode?: unknown; sellerIds?: unknown } | null;
  const zone = asked?.zoneCode;
  if (typeof zone !== 'string' || !ZONE.test(zone)) {
    return err({ code: 'validation.failed', fields: [{ path: 'zoneCode', code: 'value' }] });
  }
  const rawSellers = asked?.sellerIds ?? [];
  const sellerIds: Id<'Seller'>[] = [];
  if (!Array.isArray(rawSellers) || rawSellers.length > MAX_SELLERS) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'value' }] });
  }
  for (const raw of rawSellers) {
    const parsed = typeof raw === 'string' ? parseId<'Seller'>(raw) : null;
    if (parsed === null || !parsed.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'value' }] });
    }
    sellerIds.push(parsed.value);
  }
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched.error.code === 'promotions.disabled' ? ok(null) : switched;
  const settings = switched.value;
  if (!taxAllows(settings.rules, 'platform-free-delivery')) return ok(null);
  type Read = {
    readonly mode: FreeDeliverySettings;
    readonly zone: ShippingThresholdRecord | null;
    /** PER_SELLER: the asked sellers' own numbers; null in the whole-cart mode. */
    readonly sellers: ReadonlyMap<Id<'Seller'>, bigint> | null;
  };
  const read = await deps.unitOfWork.run<Read | null, never>(
    context.market,
    async () => {
      const mode = effectiveFreeDelivery(await deps.freeShipping.find(context.market), settings);
      if (!mode.enabled) return ok(null);
      if (mode.mode === 'PER_SELLER') {
        return ok({
          mode,
          zone: null,
          sellers:
            sellerIds.length === 0
              ? new Map<Id<'Seller'>, bigint>()
              : await deps.freeShipping.sellersOf(context.market, sellerIds),
        });
      }
      return ok({ mode, zone: await deps.thresholds.find(context.market, zone), sellers: null });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'promotions.unavailable' });
  if (read.value === null) return ok(null);
  const { mode, sellers } = read.value;
  const amount = (minor: bigint): Money | null =>
    minor > 0n ? money(minor, settings.currency) : null;
  if (sellers !== null) {
    const out = new Map<Id<'Seller'>, Money>();
    for (const sellerId of sellerIds) {
      const threshold = amount(sellers.get(sellerId) ?? mode.sellerDefaultMinor);
      if (threshold !== null) out.set(sellerId, threshold);
    }
    return ok({ mode: 'per-seller', sellers: out });
  }
  const threshold = amount(read.value.zone?.thresholdMinor ?? mode.defaultMinor);
  return ok(threshold === null ? null : { mode: 'whole-cart', threshold });
}
