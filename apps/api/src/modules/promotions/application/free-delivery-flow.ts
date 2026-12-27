import { err, money, ok, parseId, parseMinorUnits } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { areaTargetId } from '../../../platform/market-config/area-target-id';
import {
  auditCode,
  FreeShippingModeChanged,
  SellerShippingThresholdChanged,
  ShippingThresholdChanged,
} from '../domain/audit';
import { adminAccountId } from './caller';
import type { FieldIssue, PromotionsFailure } from './failures';
import { activeSettings, isStillActive } from './market-switch';
import { platformDiscountsWait, type PlatformDiscountsWait } from './platform-discounts';
import type { FreeDeliveryArea, FreeDeliveryTargets } from './ports/free-delivery-targets';
import type { PromotionsSettings } from './ports/promotions-policy';
import {
  FREE_SHIPPING_MODES,
  type FreeShippingMode,
  type FreeShippingModeRecord,
  type SellerShippingThresholdRecord,
  type ShippingThresholdRecord,
} from './ports/settings.repository';
import type { PromotionsDependencies } from './promotions-dependencies';
import { auditMoney, locked, spendFreeDeliveryProof } from './shared';

// The free-delivery settings of a Market: the switch (off until an admin turns it on), how it is
// earned (the whole cart against its zone's amount, or each seller's goods against that seller's),
// the default amounts, and the amounts of single zones and sellers. All of it is platform money
// with no budget, so one change set is one request, under one lock (the Market's mode row) and one
// version: turning it on, another way to earn it, or any amount that ends lower than it was needs a
// fresh two-step code, whether free delivery is on at that moment or not. Admin-only, refused in an
// acting-as session, audited.

/** The most zones, and the most sellers, one request may change. */
export const MAX_FREE_DELIVERY_CHANGES = 200;

const ZONE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export interface FreeDeliveryDependencies extends PromotionsDependencies {
  readonly freeDeliveryTargets: FreeDeliveryTargets;
}

/** The settings in force: the stored row with the config amount where it holds none. */
export interface FreeDeliverySettings {
  readonly enabled: boolean;
  readonly mode: FreeShippingMode;
  /** The amount of a zone with none of its own. */
  readonly defaultMinor: bigint;
  readonly sellerDefaultMinor: bigint;
  readonly version: number;
}

/** No row means off, in the whole-cart mode, with the Market default from config. */
export function effectiveFreeDelivery(
  stored: FreeShippingModeRecord | null,
  settings: PromotionsSettings,
): FreeDeliverySettings {
  const config = settings.freeShippingThresholdMinor;
  return {
    enabled: stored?.enabled ?? false,
    mode: stored?.mode ?? 'WHOLE_CART',
    defaultMinor: stored?.defaultThresholdMinor ?? config,
    sellerDefaultMinor: stored?.sellerDefaultMinor ?? config,
    version: stored?.version ?? 0,
  };
}

export interface FreeDeliveryView extends FreeDeliverySettings {
  readonly currency: string;
  readonly waitingFor: PlatformDiscountsWait | null;
  readonly zones: readonly ShippingThresholdRecord[];
  readonly sellers: readonly SellerShippingThresholdRecord[];
  readonly areas: readonly FreeDeliveryArea[];
}

async function readView(
  deps: FreeDeliveryDependencies,
  market: MarketContext,
  settings: PromotionsSettings,
): Promise<FreeDeliveryView> {
  return {
    ...effectiveFreeDelivery(await deps.freeShipping.find(market), settings),
    currency: settings.currency,
    waitingFor: platformDiscountsWait(settings, 'platform-free-delivery'),
    zones: await deps.thresholds.list(market),
    sellers: await deps.freeShipping.listSellers(market),
    areas: await deps.freeDeliveryTargets.areasOf(market),
  };
}

export async function viewFreeDelivery(
  deps: FreeDeliveryDependencies,
  context: CallContext,
): Promise<Result<FreeDeliveryView, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  return deps.unitOfWork.run<FreeDeliveryView, PromotionsFailure>(
    context.market,
    async () => ok(await readView(deps, context.market, switched.value)),
    { readOnly: true },
  );
}

export interface FreeDeliveryInput {
  /** The version of the settings the admin saw. */
  readonly expectedVersion?: unknown;
  // An absent field stays as it is.
  readonly enabled?: unknown;
  readonly mode?: unknown;
  readonly defaultMinor?: unknown;
  readonly sellerDefaultMinor?: unknown;
  /** `{ zoneCode, thresholdMinor }`; a null amount returns the zone to the default. */
  readonly zones?: unknown;
  /** `{ sellerId, thresholdMinor }`; a null amount returns the seller to the default. */
  readonly sellers?: unknown;
}

interface Change<K> {
  readonly key: K;
  readonly thresholdMinor: bigint | null;
}

interface ParsedInput {
  readonly expectedVersion: number;
  readonly enabled?: boolean;
  readonly mode?: FreeShippingMode;
  readonly defaultMinor?: bigint;
  readonly sellerDefaultMinor?: bigint;
  readonly zones: readonly Change<string>[];
  readonly sellers: readonly Change<Id<'Seller'>>[];
}

function parseInput(input: FreeDeliveryInput): Result<ParsedInput, readonly FieldIssue[]> {
  const issues: FieldIssue[] = [];
  const bad = (path: string, code = 'value') => {
    issues.push({ path, code });
    return undefined;
  };
  const amount = (raw: unknown, path: string): bigint | undefined => {
    const parsed = parseMinorUnits(raw);
    return parsed.ok && parsed.value >= 1n ? parsed.value : bad(path);
  };
  const list = <K>(
    raw: unknown,
    path: 'zones' | 'sellers',
    keyName: 'zoneCode' | 'sellerId',
    keyOf: (value: unknown) => K | null,
  ): readonly Change<K>[] => {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > MAX_FREE_DELIVERY_CHANGES) {
      bad(path);
      return [];
    }
    const seen = new Set<K>();
    const out: Change<K>[] = [];
    raw.forEach((item: unknown, index) => {
      const at = `${path}.${index}`;
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return bad(at, 'type');
      const row = item as Record<string, unknown>;
      if (Object.keys(row).some((name) => name !== keyName && name !== 'thresholdMinor')) {
        return bad(at, 'unknown-field');
      }
      const key = keyOf(row[keyName]);
      if (key === null) return bad(`${at}.${keyName}`);
      if (seen.has(key)) return bad(`${at}.${keyName}`, 'duplicate');
      seen.add(key);
      const thresholdMinor =
        row.thresholdMinor === null ? null : amount(row.thresholdMinor, `${at}.thresholdMinor`);
      if (thresholdMinor !== undefined) out.push({ key, thresholdMinor });
      return undefined;
    });
    return out;
  };

  const { expectedVersion, enabled, mode } = input ?? {};
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) {
    bad('expectedVersion', expectedVersion === undefined ? 'required' : 'value');
  }
  if (enabled !== undefined && typeof enabled !== 'boolean') bad('enabled');
  if (mode !== undefined && !(FREE_SHIPPING_MODES as readonly unknown[]).includes(mode)) {
    bad('mode');
  }
  const parsed = {
    expectedVersion: expectedVersion as number,
    ...(enabled === undefined ? {} : { enabled: enabled as boolean }),
    ...(mode === undefined ? {} : { mode: mode as FreeShippingMode }),
    ...(input?.defaultMinor === undefined
      ? {}
      : { defaultMinor: amount(input.defaultMinor, 'defaultMinor') ?? 1n }),
    ...(input?.sellerDefaultMinor === undefined
      ? {}
      : { sellerDefaultMinor: amount(input.sellerDefaultMinor, 'sellerDefaultMinor') ?? 1n }),
    zones: list(input?.zones, 'zones', 'zoneCode', (value) =>
      typeof value === 'string' && ZONE_PATTERN.test(value) ? value : null,
    ),
    sellers: list(input?.sellers, 'sellers', 'sellerId', (value) => {
      const id = typeof value === 'string' ? parseId<'Seller'>(value) : null;
      return id !== null && id.ok ? id.value : null;
    }),
  };
  return issues.length > 0 ? err(issues) : ok(parsed);
}

/**
 * Whether a change needs a fresh code: free delivery is turned on, is earned another way, or ends
 * up starting from a smaller amount anywhere, by a lower number or by clearing one that was above
 * its default. It does not matter whether free delivery is on or which mode is in force: an amount
 * lowered while it does not count would count later.
 */
export function needsFreshCode(
  before: FreeDeliverySettings,
  after: FreeDeliverySettings,
  amounts: readonly { readonly before: bigint; readonly after: bigint }[],
): boolean {
  return (
    (after.enabled && !before.enabled) ||
    after.mode !== before.mode ||
    after.defaultMinor < before.defaultMinor ||
    after.sellerDefaultMinor < before.sellerDefaultMinor ||
    amounts.some((amount) => amount.after < amount.before)
  );
}

/** One amount that ends other than it was; a null `next` returns to the default. */
export interface AmountChange<K, I extends string> {
  readonly key: K;
  /** The id of the row it has now, or null. */
  readonly rowId: Id<I> | null;
  readonly own: bigint | null;
  readonly next: bigint | null;
  readonly before: bigint;
  readonly after: bigint;
}

/** The changes that change something, with what applied before and what applies after. */
function amountChanges<K, I extends string>(
  asked: readonly Change<K>[],
  stored: ReadonlyMap<K, { readonly id: Id<I>; readonly thresholdMinor: bigint }>,
  defaultBefore: bigint,
  defaultAfter: bigint,
): readonly AmountChange<K, I>[] {
  return asked.flatMap(({ key, thresholdMinor }) => {
    const row = stored.get(key) ?? null;
    if ((row?.thresholdMinor ?? null) === thresholdMinor) return [];
    return [
      {
        key,
        rowId: row?.id ?? null,
        own: row?.thresholdMinor ?? null,
        next: thresholdMinor,
        before: row?.thresholdMinor ?? defaultBefore,
        after: thresholdMinor ?? defaultAfter,
      },
    ];
  });
}

const auditSettings = (value: FreeDeliverySettings, currency: string) => ({
  enabled: value.enabled,
  mode: auditCode(value.mode),
  default: money(value.defaultMinor, currency),
  sellerDefault: money(value.sellerDefaultMinor, currency),
  version: value.version,
});

/** Applies one change set to the free-delivery settings, all of it or nothing. */
export async function setFreeDelivery(
  deps: FreeDeliveryDependencies,
  context: CallContext,
  input: FreeDeliveryInput,
): Promise<Result<FreeDeliveryView, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const { currency } = settings;
  const parsed = parseInput(input);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.error });
  const asked = parsed.value;

  // Asked of `sellers` before the unit opens. A number may be cleared for a seller that is gone.
  const named = asked.sellers.filter((row) => row.thresholdMinor !== null).map((row) => row.key);
  if (named.length > 0) {
    const unknown = await deps.freeDeliveryTargets.unknownSellers(context, named);
    if (unknown === 'unavailable') return err({ code: 'promotions.unavailable' });
    if (unknown.length > 0) {
      return err({
        code: 'validation.failed',
        fields: asked.sellers.flatMap((row, index) =>
          unknown.includes(row.key) ? [{ path: `sellers.${index}.sellerId`, code: 'unknown' }] : [],
        ),
      });
    }
  }
  const now = deps.clock.now();

  return deps.unitOfWork.run<FreeDeliveryView, PromotionsFailure>(context.market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    const lock = await lockSettings(deps, context, settings, adminId, now);
    if (!lock.ok) return lock;
    const before = lock.value;
    if (before.version !== asked.expectedVersion) {
      return err({ code: 'promotions.free-delivery-changed' });
    }
    const wanted: FreeDeliverySettings = {
      enabled: asked.enabled ?? before.enabled,
      mode: asked.mode ?? before.mode,
      defaultMinor: asked.defaultMinor ?? before.defaultMinor,
      sellerDefaultMinor: asked.sellerDefaultMinor ?? before.sellerDefaultMinor,
      version: before.version + 1,
    };
    const zoneRows = asked.zones.length === 0 ? [] : await deps.thresholds.list(context.market);
    const zones = amountChanges(
      asked.zones,
      new Map(zoneRows.map((row) => [row.zoneCode, row])),
      before.defaultMinor,
      wanted.defaultMinor,
    );
    const sellerRows =
      asked.sellers.length === 0 ? [] : await deps.freeShipping.listSellers(context.market);
    const sellers = amountChanges(
      asked.sellers,
      new Map(sellerRows.map((row) => [row.sellerId, row])),
      before.sellerDefaultMinor,
      wanted.sellerDefaultMinor,
    );
    const settingsChanged =
      wanted.enabled !== before.enabled ||
      wanted.mode !== before.mode ||
      wanted.defaultMinor !== before.defaultMinor ||
      wanted.sellerDefaultMinor !== before.sellerDefaultMinor;
    if (!settingsChanged && zones.length === 0 && sellers.length === 0) {
      return ok(await readView(deps, context.market, settings));
    }

    // Only a service area of the Market can get an amount: an order never carries another code. A
    // code that is no area (any more) can still be cleared. A failed read aborts the write.
    if (zones.some((zone) => zone.next !== null)) {
      const areas = await deps.freeDeliveryTargets.areasOf(context.market);
      const codes = new Set(areas.map((area) => area.code));
      const unknown = new Set(
        zones.filter((zone) => zone.next !== null && !codes.has(zone.key)).map((zone) => zone.key),
      );
      if (unknown.size > 0) {
        return err({
          code: 'validation.failed',
          fields: asked.zones.flatMap((row, index) =>
            unknown.has(row.key) ? [{ path: `zones.${index}.zoneCode`, code: 'unknown' }] : [],
          ),
        });
      }
    }

    const applied = await applyFreeDeliveryChange(deps, context, {
      before,
      wanted,
      zones,
      sellers,
      currency,
      adminId,
      now,
      batchId: null,
    });
    if (!applied.ok) return applied;
    return ok(await readView(deps, context.market, settings));
  });
}

/** The rows of one change set by the amount they get, so each amount is one write. */
function byAmount<C extends { readonly next: bigint | null }>(
  changes: readonly C[],
): ReadonlyMap<bigint | null, readonly C[]> {
  const groups = new Map<bigint | null, C[]>();
  for (const change of changes) {
    const group = groups.get(change.next);
    if (group === undefined) groups.set(change.next, [change]);
    else group.push(change);
  }
  return groups;
}

/**
 * Writes a checked change set inside the caller's unit, under the lock of {@link lockSettings}: the
 * fresh code when it needs one, the settings with the next version, the rows, and one audit entry
 * for the settings and one for each area and seller. The only place these amounts are written, so
 * the code rule holds for the settings card and for the lists alike.
 */
export async function applyFreeDeliveryChange(
  deps: FreeDeliveryDependencies,
  context: CallContext,
  change: {
    readonly before: FreeDeliverySettings;
    readonly wanted: FreeDeliverySettings;
    readonly zones: readonly AmountChange<string, 'FreeShippingThreshold'>[];
    readonly sellers: readonly AmountChange<Id<'Seller'>, 'SellerShippingThreshold'>[];
    readonly currency: string;
    readonly adminId: Id<'Account'>;
    readonly now: Temporal.Instant;
    /** Shared by the audit entries of one bulk change. */
    readonly batchId: Id<'FreeDeliveryBatch'> | null;
  },
): Promise<Result<void, PromotionsFailure>> {
  const { before, wanted, currency, adminId, now, batchId } = change;
  const { market } = context;
  let proof: { sessionId: Id<'Session'>; verifiedAt: Temporal.Instant } | null = null;
  if (needsFreshCode(before, wanted, [...change.zones, ...change.sellers])) {
    const spent = await spendFreeDeliveryProof(deps, context, before.version);
    if (!spent.ok) return spent;
    proof = spent.value;
  }
  const stepUp = {
    stepUpSessionId: proof?.sessionId ?? null,
    stepUpVerifiedAt: proof?.verifiedAt ?? null,
  };

  await deps.freeShipping.save(
    market,
    {
      enabled: wanted.enabled,
      mode: wanted.mode,
      defaultThresholdMinor: wanted.defaultMinor,
      sellerDefaultMinor: wanted.sellerDefaultMinor,
      version: wanted.version,
    },
    now,
    adminId,
  );
  await deps.audit.record(
    context,
    FreeShippingModeChanged.entry('free-shipping-mode', {
      before: auditSettings(before, currency),
      after: { ...auditSettings(wanted, currency), ...stepUp },
    }),
  );

  const zones = change.zones.map((zone) => ({
    ...zone,
    rowId: zone.rowId ?? deps.ids.next<'FreeShippingThreshold'>(),
  }));
  for (const [amount, rows] of byAmount(zones)) {
    if (amount === null) {
      await deps.thresholds.removeMany(
        market,
        rows.map((row) => row.key),
      );
    } else {
      const saved = rows.map((row) => ({ newId: row.rowId, zoneCode: row.key }));
      await deps.thresholds.saveMany(market, saved, amount, now, adminId);
    }
  }
  for (const zone of zones) {
    // Names the area also after its amount is gone; the audit log takes no free text.
    const areaId = areaTargetId(market, zone.key);
    await deps.audit.record(
      context,
      ShippingThresholdChanged.entry(zone.rowId, {
        before: {
          areaId,
          threshold: auditMoney(zone.own, currency),
          effective: money(zone.before, currency),
        },
        after: {
          areaId,
          threshold: auditMoney(zone.next, currency),
          effective: money(zone.after, currency),
          batchId,
          ...stepUp,
        },
      }),
    );
  }

  const sellers = change.sellers.map((seller) => ({
    ...seller,
    rowId: seller.rowId ?? deps.ids.next<'SellerShippingThreshold'>(),
  }));
  for (const [amount, rows] of byAmount(sellers)) {
    if (amount === null) {
      await deps.freeShipping.removeSellers(
        market,
        rows.map((row) => row.key),
      );
    } else {
      const saved = rows.map((row) => ({ newId: row.rowId, sellerId: row.key }));
      await deps.freeShipping.saveSellers(market, saved, amount, now, adminId);
    }
  }
  for (const seller of sellers) {
    await deps.audit.record(
      context,
      SellerShippingThresholdChanged.entry(seller.rowId, {
        before: {
          sellerId: seller.key,
          threshold: auditMoney(seller.own, currency),
          effective: money(seller.before, currency),
        },
        after: {
          sellerId: seller.key,
          threshold: auditMoney(seller.next, currency),
          effective: money(seller.after, currency),
          batchId,
          ...stepUp,
        },
      }),
    );
  }
  return ok(undefined);
}

/**
 * The settings in force, with the Market's row locked until the unit ends. A Market with no row
 * gets one first, holding what it already had in force, so a first change locks too.
 */
export async function lockSettings(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  adminId: Id<'Account'>,
  now: Temporal.Instant,
): Promise<Result<FreeDeliverySettings, PromotionsFailure>> {
  const { mode, sellerDefaultMinor, version } = effectiveFreeDelivery(null, settings);
  await deps.freeShipping.ensure(
    context.market,
    { mode, sellerDefaultMinor, version, enabled: false, defaultThresholdMinor: null },
    now,
    adminId,
  );
  const lock = await locked(() => deps.freeShipping.findForUpdate(context.market));
  if (!lock.ok) return lock;
  return ok(effectiveFreeDelivery(lock.value, settings));
}

/** The free-delivery terms the quote uses, read inside the caller's unit; null while it is off. */
export interface FreeShippingTerms {
  readonly mode: FreeShippingMode;
  /** The amount of a zone with none of its own. */
  readonly defaultMinor: bigint;
  readonly sellerDefaultMinor: bigint;
  /** PER_SELLER only: the cart sellers' own numbers; a seller absent uses the default. */
  readonly sellers: ReadonlyMap<Id<'Seller'>, bigint>;
}

export async function loadFreeShippingTerms(
  deps: PromotionsDependencies,
  market: MarketContext,
  settings: PromotionsSettings,
  sellerIds: readonly Id<'Seller'>[],
): Promise<FreeShippingTerms | null> {
  const { enabled, mode, defaultMinor, sellerDefaultMinor } = effectiveFreeDelivery(
    await deps.freeShipping.find(market),
    settings,
  );
  if (!enabled) return null;
  const sellers =
    mode === 'PER_SELLER' && sellerIds.length > 0
      ? await deps.freeShipping.sellersOf(market, sellerIds)
      : new Map<Id<'Seller'>, bigint>();
  return { mode, defaultMinor, sellerDefaultMinor, sellers };
}
