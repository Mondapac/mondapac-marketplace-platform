import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { isActingAsSession } from './acting-as';
import { marketAllergens, sellerCallerOf, type SellerCaller } from './ai/label-read.flow';
import {
  barcodeDraftOf,
  barcodeSourceOf,
  isGtin,
  type BarcodeDraft,
  type BarcodeSourceAttribution,
} from '../domain/food-barcode';
import {
  MARKET_BARCODE_LIMITS,
  SELLER_BARCODE_LIMITS,
  rateVerdict,
  type RateLimit,
} from '../domain/rate-limits';
import type { MarketDayCalendar } from './ports/description-writer';
import type { FoodBarcodeSource, FoodBarcodeSwitch } from './ports/food-barcode';
import type { FoodVocabularyReader } from './ports/food-vocabulary.reader';
import type { RateCounterKeys } from './ports/rate-counter-keys';
import type { RateCounterRepository } from './ports/rate-counter.repository';

// The barcode lookup of the Food facts card (diet and allergen plan 8b; DA2 part 5). The seller
// types or scans a pack's GTIN; the server asks the open product database (Open Food Facts, data
// under the Open Database Licence) and turns its record into a draft of the card: allergen codes of
// the Market's list, bounded numbers, plain text. The seller panel puts the draft into the form
// marked "From barcode database", with the source named; nothing is kept until the seller saves the
// form through the usual product save and its checks. No AI is involved. The lookup stays off until
// the data licence is cleared (`food-entry-barcode` cannot be switched on before then) and while the
// stack names no User-Agent. The GTIN and the record are not stored or logged: codes and counts only.

/** How long the database may take before the seller enters by hand. */
export const BARCODE_LOOKUP_TIMEOUT_MS = 5000;

export interface FoodBarcodeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly counters: RateCounterRepository;
  readonly counterKeys: RateCounterKeys;
  readonly clock: Clock;
  readonly calendar: MarketDayCalendar;
  readonly barcodeSource: FoodBarcodeSource;
  readonly barcodeSwitch: FoodBarcodeSwitch;
  readonly foodVocabulary: FoodVocabularyReader;
}

export interface FoodBarcodeStatus {
  /** False: the seller form hides "Look up barcode" and the seller enters by hand. */
  readonly available: boolean;
  /** The Market's IANA zone; the daily lookups reset at its midnight. */
  readonly resetZone: string;
}

export interface FoodBarcodeResult extends BarcodeDraft {
  /** The database the draft came from, its licence and the record's page, shown with the draft. */
  readonly source: BarcodeSourceAttribution;
}

export type FoodBarcodeFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.acting-as-refused' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** The lookup is off (setting, licence, or no User-Agent on this stack): by hand. */
  | { readonly code: 'food-barcode.off' }
  | {
      readonly code: 'food-barcode.limit-reached';
      readonly retryAfterSeconds: number;
      readonly resetZone: string;
    }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  /** No record of the GTIN, or one without any food fact. */
  | { readonly code: 'food-barcode.not-found' }
  /** The database did not answer in time or answered badly. */
  | { readonly code: 'food-barcode.failed' };

const logger = new Logger('FoodBarcodeLookup');

/** The Market's setting and the stack's configuration; any error is off. */
async function availableFor(deps: FoodBarcodeDependencies, context: CallContext): Promise<boolean> {
  try {
    return deps.barcodeSource.configured() && (await deps.barcodeSwitch.on(context)) === true;
  } catch {
    logger.warn({
      msg: 'catalog.food-barcode-availability-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return false;
  }
}

/** Whether "Look up barcode" may be offered now (never in an acting-as session). */
export async function foodBarcodeStatus(
  deps: FoodBarcodeDependencies,
  context: CallContext,
): Promise<Result<FoodBarcodeStatus, FoodBarcodeFailure>> {
  if (sellerCallerOf(context) === null) return err({ code: 'access.denied' });
  const resetZone = deps.calendar.zoneOf(context.market);
  if (isActingAsSession(context.actor)) return ok({ available: false, resetZone });
  return ok({ available: await availableFor(deps, context), resetZone });
}

/**
 * Counts one lookup: the seller's counters first, the Market's minute ceiling only when those
 * allowed it (the database allows 15 reads a minute from one address). A used-up day lasts until
 * the Market's midnight. A store that cannot count is unavailable.
 */
async function reserveLookup(
  deps: FoodBarcodeDependencies,
  context: CallContext,
  caller: SellerCaller,
): Promise<FoodBarcodeFailure | null> {
  const { market } = context;
  const now = deps.clock.now();
  const day = deps.calendar.dayOf(market, now);
  const subjectOf = (limit: RateLimit): string =>
    limit.kind === 'barcode.seller.day'
      ? `${caller.sellerId}|${day}`
      : limit.kind === 'barcode.seller.minute'
        ? caller.sellerId
        : limit.kind === 'barcode.market.minute'
          ? 'market'
          : caller.accountId;
  const reserve = async (limits: readonly RateLimit[]): Promise<FoodBarcodeFailure | null> => {
    const counters = limits.map((limit) => ({
      limit,
      keyHash: deps.counterKeys.keyOf(market, limit.kind, subjectOf(limit)),
    }));
    const reserved = await deps.unitOfWork.run(market, async () =>
      ok(await deps.counters.reserve(market, counters, now)),
    );
    if (!reserved.ok) return { code: 'access.unavailable' };
    const verdict = rateVerdict(limits, reserved.value, now);
    if (verdict.allowed) return null;
    const dayUsedUp = limits.some(
      (limit) =>
        limit.kind.endsWith('.day') &&
        (reserved.value.find((r) => r.kind === limit.kind)?.count ?? 0) > limit.limit,
    );
    if (dayUsedUp) {
      const midnight = deps.calendar.nextMidnight(market, now);
      return {
        code: 'food-barcode.limit-reached',
        retryAfterSeconds: Math.max(1, Math.ceil(now.until(midnight).total({ unit: 'seconds' }))),
        resetZone: deps.calendar.zoneOf(market),
      };
    }
    return { code: 'request.throttled', retryAfterSeconds: verdict.retryAfterSeconds };
  };
  try {
    return (await reserve(SELLER_BARCODE_LIMITS)) ?? (await reserve(MARKET_BARCODE_LIMITS));
  } catch {
    return { code: 'access.unavailable' };
  }
}

/**
 * One lookup. Order: who (a seller user, not acting-as), the setting and the stack (off: by hand),
 * the GTIN's form and check digit, the Market's allergen list, the limits, the database call outside
 * any unit of work, then the strict read of the record.
 */
export async function lookUpFoodBarcode(
  deps: FoodBarcodeDependencies,
  context: CallContext,
  gtin: unknown,
): Promise<Result<FoodBarcodeResult, FoodBarcodeFailure>> {
  const result = await lookUp(deps, context, gtin);
  logger.log({
    msg: 'catalog.food-barcode-lookup',
    outcome: result.ok ? 'found' : result.error.code,
    ...(result.ok
      ? {
          contains: result.value.contains.length,
          mayContain: result.value.mayContain.length,
          unmatched: result.value.unmatchedAllergens,
          nutrients: Object.values(result.value.nutrition).filter((value) => value !== null).length,
          ingredients: result.value.ingredients !== null,
        }
      : {}),
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return result;
}

async function lookUp(
  deps: FoodBarcodeDependencies,
  context: CallContext,
  gtin: unknown,
): Promise<Result<FoodBarcodeResult, FoodBarcodeFailure>> {
  const caller = sellerCallerOf(context);
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAsSession(context.actor)) return err({ code: 'access.acting-as-refused' });
  if (!(await availableFor(deps, context))) return err({ code: 'food-barcode.off' });
  if (typeof gtin !== 'string' || !isGtin(gtin)) {
    return err({ code: 'validation.failed', fields: [{ path: 'gtin', code: 'format' }] });
  }
  const allergens = await marketAllergens(deps, context);
  if (!allergens.ok) return err({ code: 'access.unavailable' });
  if (allergens.value.length === 0) return err({ code: 'food-barcode.off' });

  const refused = await reserveLookup(deps, context, caller);
  if (refused !== null) return err(refused);

  let answer;
  try {
    answer = await deps.barcodeSource.lookup(gtin, BARCODE_LOOKUP_TIMEOUT_MS);
  } catch {
    return err({ code: 'food-barcode.failed' });
  }
  if (!answer.ok) {
    if (answer.failure === 'not-found') return err({ code: 'food-barcode.not-found' });
    if (answer.failure === 'not-configured') return err({ code: 'food-barcode.off' });
    return err({ code: 'food-barcode.failed' });
  }
  const draft = barcodeDraftOf(
    answer.product,
    allergens.value.map((allergen) => allergen.code),
  );
  if (!draft.ok) return err({ code: draft.error });
  return ok({ ...draft.value, source: barcodeSourceOf(gtin) });
}
