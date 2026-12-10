import { err, ok, parseId, parseMinorUnits } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import {
  auditCode,
  FreeShippingModeChanged,
  SellerShippingThresholdChanged,
} from '../domain/audit';
import { adminAccountId } from './caller';
import type { PromotionsFailure } from './failures';
import { activeSettings, isStillActive } from './market-switch';
import type { PromotionsSettings } from './ports/promotions-policy';
import {
  FREE_SHIPPING_MODES,
  type FreeShippingMode,
  type FreeShippingModeRecord,
  type SellerShippingThresholdRecord,
} from './ports/settings.repository';
import type { PromotionsDependencies } from './promotions-dependencies';
import { auditMoney, locked, spendPlatformFundingProof } from './shared';

// Per-seller free delivery (summary seller link PR 4). The admin chooses how free delivery is
// earned in the Market: the whole cart against the zone's threshold (the default, and what a Market
// with no row has), or each seller's goods against that seller's own threshold (a number per
// seller, or the mode's default). Free delivery is platform money, so a change of mode, a lower
// default or a seller's number below the default needs a fresh two-step code, like a zone's
// threshold below the Market default. Admin-only, refused in an acting-as session, audited.

/** The mode in force: the stored row, else whole cart with the Market's config default. */
export function effectiveMode(
  stored: FreeShippingModeRecord | null,
  settings: PromotionsSettings,
): FreeShippingModeRecord {
  return stored ?? { mode: 'WHOLE_CART', sellerDefaultMinor: settings.freeShippingThresholdMinor };
}

export interface FreeShippingModeView {
  readonly currency: string;
  readonly mode: FreeShippingMode;
  readonly sellerDefaultMinor: bigint;
  /** `stored`: an admin set it; `config`: no row yet, the Market defaults. */
  readonly source: 'stored' | 'config';
  /** The sellers with a number of their own, by seller id. */
  readonly sellers: readonly SellerShippingThresholdRecord[];
}

export async function viewFreeShippingMode(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<FreeShippingModeView, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  return deps.unitOfWork.run<FreeShippingModeView, PromotionsFailure>(
    context.market,
    async () => {
      const stored = await deps.freeShipping.find(context.market);
      const mode = effectiveMode(stored, settings);
      return ok({
        currency: settings.currency,
        mode: mode.mode,
        sellerDefaultMinor: mode.sellerDefaultMinor,
        source: stored === null ? 'config' : 'stored',
        sellers: await deps.freeShipping.listSellers(context.market),
      });
    },
    { readOnly: true },
  );
}

const auditMode = (record: FreeShippingModeRecord, currency: string) => ({
  mode: auditCode(record.mode),
  sellerDefault: { amount: record.sellerDefaultMinor, currency },
});

/** Sets the Market's free-delivery mode and the per-seller default. */
export async function setFreeShippingMode(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly mode?: unknown; readonly sellerDefaultMinor?: unknown },
): Promise<Result<FreeShippingModeRecord, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const fields: { path: string; code: string }[] = [];
  const mode = input?.mode;
  if (typeof mode !== 'string' || !(FREE_SHIPPING_MODES as readonly string[]).includes(mode)) {
    fields.push({ path: 'mode', code: input?.mode === undefined ? 'required' : 'value' });
  }
  let sellerDefault: bigint | null = null;
  if (input?.sellerDefaultMinor === undefined || input.sellerDefaultMinor === null) {
    fields.push({ path: 'sellerDefaultMinor', code: 'required' });
  } else {
    const parsed = parseMinorUnits(input.sellerDefaultMinor);
    if (!parsed.ok || parsed.value < 1n) fields.push({ path: 'sellerDefaultMinor', code: 'value' });
    else sellerDefault = parsed.value;
  }
  if (fields.length > 0 || sellerDefault === null) {
    return err({ code: 'validation.failed', fields });
  }
  const next: FreeShippingModeRecord = {
    mode: mode as FreeShippingMode,
    sellerDefaultMinor: sellerDefault,
  };
  const now = deps.clock.now();

  return deps.unitOfWork.run<FreeShippingModeRecord, PromotionsFailure>(
    context.market,
    async () => {
      if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
      // Read with the row locked, so two changes cannot both pass the step-up rule on a stale row.
      const lock = await lockMode(deps, context, settings, adminId, now);
      if (!lock.ok) return lock;
      const was = lock.value;
      if (was.mode === next.mode && was.sellerDefaultMinor === next.sellerDefaultMinor) {
        return ok(next);
      }
      // Another way to earn free delivery, or free delivery from a lower spend, changes what the
      // platform pays for deliveries: a fresh code.
      let proof: { sessionId: Id<'Session'>; verifiedAt: Temporal.Instant } | null = null;
      if (was.mode !== next.mode || next.sellerDefaultMinor < was.sellerDefaultMinor) {
        const spent = await spendPlatformFundingProof(deps, context);
        if (!spent.ok) return spent;
        proof = spent.value;
      }
      await deps.freeShipping.save(context.market, next, now, adminId);
      await deps.audit.record(
        context,
        FreeShippingModeChanged.entry('free-shipping-mode', {
          before: auditMode(was, settings.currency),
          after: {
            ...auditMode(next, settings.currency),
            stepUpSessionId: proof?.sessionId ?? null,
            stepUpVerifiedAt: proof?.verifiedAt ?? null,
          },
        }),
      );
      return ok(next);
    },
  );
}

/** Sets a seller's own threshold; `thresholdMinor` null returns the seller to the default. */
export async function setSellerShippingThreshold(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly sellerId?: unknown; readonly thresholdMinor?: unknown },
): Promise<
  Result<
    { readonly sellerId: Id<'Seller'>; readonly thresholdMinor: bigint | null },
    PromotionsFailure
  >
> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const fields: { path: string; code: string }[] = [];
  const parsedSeller =
    typeof input?.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
  if (parsedSeller === null || !parsedSeller.ok) fields.push({ path: 'sellerId', code: 'value' });
  let threshold: bigint | null = null;
  if (input?.thresholdMinor === undefined) {
    fields.push({ path: 'thresholdMinor', code: 'required' });
  } else if (input.thresholdMinor !== null) {
    const parsed = parseMinorUnits(input.thresholdMinor);
    if (!parsed.ok || parsed.value < 1n) fields.push({ path: 'thresholdMinor', code: 'value' });
    else threshold = parsed.value;
  }
  if (fields.length > 0 || parsedSeller === null || !parsedSeller.ok) {
    return err({ code: 'validation.failed', fields });
  }
  const sellerId = parsedSeller.value;
  const now = deps.clock.now();

  return deps.unitOfWork.run(context.market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    // The mode row locked: a default lowered at the same time cannot let a number slip past.
    const lock = await lockMode(deps, context, settings, adminId, now);
    if (!lock.ok) return lock;
    const mode = lock.value;
    const before = await deps.freeShipping.findSeller(context.market, sellerId);
    if ((before?.thresholdMinor ?? null) === threshold)
      return ok({ sellerId, thresholdMinor: threshold });
    // Free delivery from a lower spend than the seller had is platform money: a fresh code. That
    // covers a number below the default, and clearing a number above it (the seller falls back to
    // the lower default; Sajad B1).
    const effectiveBefore = before?.thresholdMinor ?? mode.sellerDefaultMinor;
    const effectiveAfter = threshold ?? mode.sellerDefaultMinor;
    let proof: { sessionId: Id<'Session'>; verifiedAt: Temporal.Instant } | null = null;
    if (effectiveAfter < effectiveBefore) {
      const spent = await spendPlatformFundingProof(deps, context);
      if (!spent.ok) return spent;
      proof = spent.value;
    }
    const rowId = before?.id ?? deps.ids.next<'SellerShippingThreshold'>();
    if (threshold === null) await deps.freeShipping.removeSeller(context.market, sellerId);
    else
      await deps.freeShipping.saveSeller(context.market, rowId, sellerId, threshold, now, adminId);
    await deps.audit.record(
      context,
      SellerShippingThresholdChanged.entry(rowId, {
        before: {
          sellerId,
          threshold: auditMoney(before?.thresholdMinor ?? null, settings.currency),
        },
        after: {
          sellerId,
          threshold: auditMoney(threshold, settings.currency),
          stepUpSessionId: proof?.sessionId ?? null,
          stepUpVerifiedAt: proof?.verifiedAt ?? null,
        },
      }),
    );
    return ok({ sellerId, thresholdMinor: threshold });
  });
}

/**
 * The mode in force, with its row locked until the unit ends. A Market with no row gets one first,
 * holding the config defaults (what it already had in force), so a first change locks too.
 */
async function lockMode(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  adminId: Id<'Account'>,
  now: Temporal.Instant,
): Promise<Result<FreeShippingModeRecord, PromotionsFailure>> {
  await deps.freeShipping.ensure(context.market, effectiveMode(null, settings), now, adminId);
  const lock = await locked(() => deps.freeShipping.findForUpdate(context.market));
  if (!lock.ok) return lock;
  return ok(effectiveMode(lock.value, settings));
}

/** The free-delivery terms the quote uses, read inside the caller's unit. */
export interface FreeShippingTerms {
  readonly mode: FreeShippingMode;
  readonly sellerDefaultMinor: bigint;
  /** PER_SELLER only: the cart sellers' own numbers; a seller absent uses the default. */
  readonly sellers: ReadonlyMap<Id<'Seller'>, bigint>;
}

export async function loadFreeShippingTerms(
  deps: PromotionsDependencies,
  market: MarketContext,
  settings: PromotionsSettings,
  sellerIds: readonly Id<'Seller'>[],
): Promise<FreeShippingTerms> {
  const mode = effectiveMode(await deps.freeShipping.find(market), settings);
  const sellers =
    mode.mode === 'PER_SELLER' && sellerIds.length > 0
      ? await deps.freeShipping.sellersOf(market, sellerIds)
      : new Map<Id<'Seller'>, bigint>();
  return { ...mode, sellers };
}
