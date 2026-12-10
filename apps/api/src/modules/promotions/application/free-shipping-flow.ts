import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Money, Result } from '@mondapac/shared-kernel';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import type { PromotionsDependencies } from './promotions-dependencies';

// What a buyer may be told about free delivery: the goods amount at which a zone's deliveries are
// free (the admin's per-zone number, or the Market default). It is the same number the quote's
// free-shipping promotion uses, and it is given only where the quote would give the discount:
// promotions on, and the platform's money allowed (the tax ruling confirmed; a real order is never
// a test order). A page never states or computes it. The checkout quote never runs in test mode
// (ordering always asks with testMode false), so the test-mode allowance of the quote engine does
// not apply to a real cart: before the ruling is confirmed the card is hidden, exactly where the
// quote would give no discount. A threshold of zero means every order is free in the quote; there
// is no amount to work towards, so it is answered as no threshold.

const ZONE = /^[A-Za-z0-9_-]{1,64}$/;

/** The zone's free-delivery threshold, or null when delivery is not free over any amount there. */
export async function viewFreeShippingThreshold(
  deps: PromotionsDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<Money | null, PromotionsFailure>> {
  const zone = (input as { zoneCode?: unknown } | null)?.zoneCode;
  if (typeof zone !== 'string' || !ZONE.test(zone)) {
    return err({ code: 'validation.failed', fields: [{ path: 'zoneCode', code: 'value' }] });
  }
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched.error.code === 'promotions.disabled' ? ok(null) : switched;
  const settings = switched.value;
  if (!settings.rules.gstRulingConfirmed) return ok(null);
  const row = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.thresholds.find(context.market, zone)),
    { readOnly: true },
  );
  if (!row.ok) return err({ code: 'promotions.unavailable' });
  const minor = row.value?.thresholdMinor ?? settings.freeShippingThresholdMinor;
  return ok(minor > 0n ? money(minor, settings.currency) : null);
}
