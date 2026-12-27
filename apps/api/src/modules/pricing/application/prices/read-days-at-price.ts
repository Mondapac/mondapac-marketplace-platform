import { err, intersectSpans, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, TimeSpan } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_PRICE_BATCH,
  MAX_PRICE_DAYS_SPANS,
  MAX_PRICE_HISTORY_WINDOW_DAYS,
  priceKeyOf,
  type PriceKey,
  type PricingBatchTooLarge,
  type PricingValidationFailed,
} from '../../contracts/pricing.facade';
import { daysAtPrice } from '../../domain/price-history';
import type { PriceSeriesRepository } from '../ports/price-series.repository';

export interface DaysAtPriceInput {
  readonly asks: readonly {
    readonly key: { readonly offerId: string; readonly variantId: string };
    readonly price: { readonly amount: bigint; readonly currency: string };
    /** Only the time in these spans counts: when buyers could buy the unit. */
    readonly during: readonly TimeSpan[];
  }[];
  readonly windowDays: number;
}

export type DaysAtPriceFailure = PricingValidationFailed | PricingBatchTooLarge;

export interface DaysAtPriceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly series: PriceSeriesRepository;
  readonly clock: Clock;
}

/**
 * The most regular records, and special ones, of one key in the window that are loaded. Buyers' pages
 * ask for this, and a seller can change a price at will: a key with more is "not known".
 */
export const MAX_PRICE_RECORDS = 200;

const CURRENCY = /^[A-Z]{3}$/;

/** Ascending and apart, only the last one open: no time can count twice. */
function areSpans(value: unknown): value is readonly TimeSpan[] {
  if (!Array.isArray(value) || value.length > MAX_PRICE_DAYS_SPANS) return false;
  let end: Temporal.Instant | null = null;
  for (const [index, raw] of (value as readonly (Partial<TimeSpan> | null)[]).entries()) {
    const { from, to } = (raw ?? {}) as { from?: unknown; to?: unknown };
    if (!(from instanceof Temporal.Instant)) return false;
    if (index > 0 && (end === null || Temporal.Instant.compare(from, end) < 0)) return false;
    if (to !== null && !(to instanceof Temporal.Instant)) return false;
    if (to !== null && Temporal.Instant.compare(from, to) > 0) return false;
    end = to;
  }
  return true;
}

const refused = (path: string, code: string) =>
  err<PricingValidationFailed>({ code: 'validation.failed', fields: [{ path, code }] });

/**
 * Reads, in one read-only unit and one query, how many whole days of the last `windowDays` days
 * (ending now), counting only the time in the ask's `during`, the effective price of each asked (Offer,
 * Variant) was exactly the asked price (the was-price fact). Shared by the pair below; the answers are in the order of the asks. Null when
 * the key has no series in the context's Market (another Market's key is not found, the same
 * answer) or its price changed more than {@link MAX_PRICE_RECORDS} times in the window. Only prices that were in force count: no Cost, no hold, no pending or rejected record
 * (ADR-0024).
 */
export async function readDaysAtPrice(
  deps: DaysAtPriceDependencies,
  context: CallContext,
  input: DaysAtPriceInput,
): Promise<Result<readonly (number | null)[], DaysAtPriceFailure>> {
  const raw = input as Partial<DaysAtPriceInput> | null;
  if (!Array.isArray(raw?.asks)) return refused('asks', 'type');
  if (raw.asks.length > MAX_PRICE_BATCH) return err({ code: 'batch.too-large' });
  const asks: {
    readonly key: PriceKey;
    readonly price: { readonly amount: bigint; readonly currency: string };
    readonly during: readonly TimeSpan[];
  }[] = [];
  for (const ask of raw.asks as readonly (Partial<DaysAtPriceInput['asks'][number]> | null)[]) {
    const { offerId: rawOffer, variantId: rawVariant } = ask?.key ?? {};
    const offerId = typeof rawOffer === 'string' ? parseId<'Offer'>(rawOffer) : null;
    const variantId = typeof rawVariant === 'string' ? parseId<'Variant'>(rawVariant) : null;
    if (offerId === null || !offerId.ok || variantId === null || !variantId.ok) {
      return refused('key', 'format');
    }
    const price = ask?.price;
    if (
      typeof price?.amount !== 'bigint' ||
      price.amount < 1n ||
      typeof price.currency !== 'string' ||
      !CURRENCY.test(price.currency)
    ) {
      return refused('price', 'value');
    }
    const during: unknown = ask?.during;
    if (!areSpans(during)) return refused('during', 'value');
    asks.push({
      key: { offerId: offerId.value, variantId: variantId.value },
      price: { amount: price.amount, currency: price.currency },
      during,
    });
  }
  const windowDays = raw.windowDays;
  if (
    typeof windowDays !== 'number' ||
    !Number.isInteger(windowDays) ||
    windowDays < 1 ||
    windowDays > MAX_PRICE_HISTORY_WINDOW_DAYS
  ) {
    return refused('windowDays', 'range');
  }
  if (asks.length === 0) return ok([]);
  const now = deps.clock.now();
  const from = now.subtract({ hours: windowDays * 24 });
  const keys = [...new Map(asks.map(({ key }) => [priceKeyOf(key), key])).values()];
  return deps.unitOfWork.run<readonly (number | null)[], DaysAtPriceFailure>(
    context.market,
    async () => {
      const found = new Map(
        (await deps.series.findInForceSince(context.market, keys, from, MAX_PRICE_RECORDS)).map(
          (state) => [priceKeyOf(state), state],
        ),
      );
      return ok(
        asks.map(({ key, price, during }) => {
          const state = found.get(priceKeyOf(key));
          if (state === undefined) return null;
          const counted = intersectSpans(during, [{ from, to: null }]);
          return daysAtPrice(state, price, counted, now);
        }),
      );
    },
    { readOnly: true },
  );
}
