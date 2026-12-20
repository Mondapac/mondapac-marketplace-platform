import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isActingAsSession } from '../acting-as';
import { ALLERGEN_CODES, FOOD_FACTS_FIELDS } from '../../domain/food-facts';
import {
  LABEL_PHOTO_MAX_BYTES,
  LABEL_READ_INSTRUCTIONS,
  LABEL_READ_MAX_OUTPUT_TOKENS,
  LABEL_READ_PROMPT_VERSION,
  LABEL_READ_TIMEOUT_MS,
  labelDraftOf,
  labelReadQuestion,
  type LabelReadDraft,
} from '../../domain/food-label-read';
import { vocabularyName } from '../../domain/food-vocabulary';
import {
  MARKET_LABEL_READ_LIMITS,
  SELLER_LABEL_READ_LIMITS,
  rateVerdict,
  type RateLimit,
} from '../../domain/rate-limits';
import type { MarketDayCalendar } from '../ports/description-writer';
import type { FoodVocabularyReader } from '../ports/food-vocabulary.reader';
import type {
  LabelPhotoPreparer,
  LabelPhotoRefusal,
  LabelReadModel,
  LabelReadSwitch,
} from '../ports/label-read';
import type { RateCounterKeys } from '../ports/rate-counter-keys';
import type { RateCounterRepository } from '../ports/rate-counter.repository';

// Reading the label photo of a food pack into a draft of the Food facts card (diet and allergen plan
// 8b, decision T8; DA2 part 5; ADR-0061). The model copies what is printed; the server cleans it
// into codes of the Market's list and numbers within the attribute bounds; the seller panel puts it
// into the form marked "Read from label", and nothing is kept until the seller saves the form
// through the usual product save, with every usual check (R4). The photo, the answer and the draft
// are not stored or logged: the log has codes and counts only.

export interface LabelReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly counters: RateCounterRepository;
  readonly counterKeys: RateCounterKeys;
  readonly clock: Clock;
  readonly calendar: MarketDayCalendar;
  readonly labelModel: LabelReadModel;
  readonly labelSwitch: LabelReadSwitch;
  readonly labelPhotos: LabelPhotoPreparer;
  readonly foodVocabulary: FoodVocabularyReader;
}

export interface LabelReadStatus {
  /** False: the seller form hides "Read from label photo" and the seller enters by hand. */
  readonly available: boolean;
  /** Why not: `off` (method, AI or a switch off; no model) or `paused` (a spend cap is full). */
  readonly reason: 'off' | 'paused' | null;
  /** The Market's IANA zone; the daily readings reset at its midnight. */
  readonly resetZone: string;
}

export interface LabelReadResult extends LabelReadDraft {
  readonly promptVersion: string;
}

export type LabelReadFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.acting-as-refused' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** The method, the AI or a switch is off, or no model is set: the seller enters by hand. */
  | { readonly code: 'food-label.read-off' }
  /** A spend cap of the AI is full: the seller enters by hand until it resets. */
  | { readonly code: 'food-label.paused' }
  | {
      readonly code: 'food-label.limit-reached';
      readonly retryAfterSeconds: number;
      readonly resetZone: string;
    }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: LabelPhotoRefusal }
  /** The answer was not what was asked for. */
  | { readonly code: 'food-label.unreadable' }
  /** Nothing usable was on the photo. */
  | { readonly code: 'food-label.nothing-read' }
  /** The provider failed, timed out or stopped early. */
  | { readonly code: 'food-label.failed' };

const logger = new Logger('FoodLabelRead');

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** The photo as base64 text, with its padding. */
const MAX_BASE64_LENGTH = Math.ceil(LABEL_PHOTO_MAX_BYTES / 3) * 4;

export interface SellerCaller {
  readonly accountId: Id<'Account'>;
  readonly sellerId: Id<'Seller'>;
}

/** The seller user calling, or null for any other caller. */
export function sellerCallerOf(context: CallContext): SellerCaller | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'seller') return null;
  if (actor.sellerId === null) return null;
  return { accountId: actor.accountId, sellerId: actor.sellerId };
}

/** The Market's method switch and the gateway's answer for this seller; any error is off. */
async function availabilityOf(
  deps: LabelReadDependencies,
  context: CallContext,
  caller: SellerCaller,
): Promise<'on' | 'off' | 'paused'> {
  try {
    if (!(await deps.labelSwitch.ready(context))) return 'off';
    const answer = await deps.labelModel.availability(context, caller.sellerId);
    return answer === 'on' ? 'on' : answer === 'over-budget' ? 'paused' : 'off';
  } catch {
    // Off on any error (R8); the warning carries no message of the error, codes only.
    logger.warn({
      msg: 'catalog.food-label-read-availability-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return 'off';
  }
}

/** Whether "Read from label photo" may be offered now (never in an acting-as session, R3). */
export async function labelReadStatus(
  deps: LabelReadDependencies,
  context: CallContext,
): Promise<Result<LabelReadStatus, LabelReadFailure>> {
  const caller = sellerCallerOf(context);
  if (caller === null) return err({ code: 'access.denied' });
  const resetZone = deps.calendar.zoneOf(context.market);
  if (isActingAsSession(context.actor)) return ok({ available: false, reason: 'off', resetZone });
  const state = await availabilityOf(deps, context, caller);
  return ok({ available: state === 'on', reason: state === 'on' ? null : state, resetZone });
}

/**
 * The Market's allergen codes and English names, from the published options of `food-contains`:
 * only active, not merged options whose code the platform knows. Empty when none (no food Market).
 */
export async function marketAllergens(
  deps: Pick<LabelReadDependencies, 'unitOfWork' | 'foodVocabulary'>,
  context: CallContext,
): Promise<Result<readonly { readonly code: string; readonly name: string }[], null>> {
  const read = await deps.unitOfWork.run(
    context.market,
    async () =>
      ok(await deps.foodVocabulary.publishedOptions(context.market, [FOOD_FACTS_FIELDS.contains])),
    { readOnly: true },
  );
  if (!read.ok) return err(null);
  const options = read.value.get(FOOD_FACTS_FIELDS.contains) ?? [];
  return ok(
    [...options]
      .filter(
        (option) =>
          option.active &&
          option.mergedInto === null &&
          (ALLERGEN_CODES as readonly string[]).includes(option.code),
      )
      .sort((a, b) => a.position - b.position)
      .map((option) => ({
        code: option.code,
        name: vocabularyName(option.labels, 'en', 'en') ?? option.code,
      })),
  );
}

/**
 * Counts one reading: the seller's counters first, the Market's ceiling only when those allowed it.
 * A used-up day lasts until the Market's midnight. A store that cannot count is unavailable.
 */
async function reserveReading(
  deps: LabelReadDependencies,
  context: CallContext,
  caller: SellerCaller,
): Promise<LabelReadFailure | null> {
  const { market } = context;
  const now = deps.clock.now();
  const day = deps.calendar.dayOf(market, now);
  const subjectOf = (limit: RateLimit): string =>
    limit.kind === 'label-read.seller.day'
      ? `${caller.sellerId}|${day}`
      : limit.kind === 'label-read.market.day'
        ? day
        : caller.accountId;
  const reserve = async (limits: readonly RateLimit[]): Promise<LabelReadFailure | null> => {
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
        code: 'food-label.limit-reached',
        retryAfterSeconds: Math.max(1, Math.ceil(now.until(midnight).total({ unit: 'seconds' }))),
        resetZone: deps.calendar.zoneOf(market),
      };
    }
    return { code: 'request.throttled', retryAfterSeconds: verdict.retryAfterSeconds };
  };
  try {
    return (await reserve(SELLER_LABEL_READ_LIMITS)) ?? (await reserve(MARKET_LABEL_READ_LIMITS));
  } catch {
    return { code: 'access.unavailable' };
  }
}

/** The body: `{ data }`, the photo as standard base64 of at most 4 MiB. */
function photoOf(body: unknown): Result<Buffer, LabelReadFailure> {
  const invalid = (path: string, code: string): LabelReadFailure => ({
    code: 'validation.failed',
    fields: [{ path, code }],
  });
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err(invalid('', 'type'));
  }
  const { data } = body as { readonly data?: unknown };
  if (typeof data !== 'string' || data.length === 0) return err(invalid('data', 'required'));
  if (data.length > MAX_BASE64_LENGTH) return err({ code: 'file.too-large' });
  if (data.length % 4 !== 0 || !BASE64.test(data)) return err(invalid('data', 'format'));
  return ok(Buffer.from(data, 'base64'));
}

/**
 * One reading. Order: who (a seller user, not acting-as), the Market's method switch and the
 * gateway (off: by hand, and the body is never decoded), the body, the Market's allergen list, the limits, the photo decoded and written
 * again from its pixels, the model call outside any unit of work, then the strict parse. The limits
 * are counted before the decode on purpose: decoding is the costly step, so a burst of bad photos
 * spends the caller's own counters, not the server's CPU.
 */
export async function readFoodLabel(
  deps: LabelReadDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<LabelReadResult, LabelReadFailure>> {
  const result = await read(deps, context, body);
  logger.log({
    msg: 'catalog.food-label-read',
    outcome: result.ok ? 'read' : result.error.code,
    ...(result.ok
      ? {
          contains: result.value.contains.length,
          mayContain: result.value.mayContain.length,
          nutrients: Object.values(result.value.nutrition).filter((value) => value !== null).length,
          ingredients: result.value.ingredients !== null,
        }
      : {}),
    promptVersion: LABEL_READ_PROMPT_VERSION,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return result;
}

async function read(
  deps: LabelReadDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<LabelReadResult, LabelReadFailure>> {
  const caller = sellerCallerOf(context);
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAsSession(context.actor)) return err({ code: 'access.acting-as-refused' });
  // Availability first: while reading is off, a body is never decoded (Hassan NIT-1).
  const state = await availabilityOf(deps, context, caller);
  if (state === 'paused') return err({ code: 'food-label.paused' });
  if (state !== 'on') return err({ code: 'food-label.read-off' });
  const photo = photoOf(body);
  if (!photo.ok) return photo;
  const allergens = await marketAllergens(deps, context);
  if (!allergens.ok) return err({ code: 'access.unavailable' });
  if (allergens.value.length === 0) return err({ code: 'food-label.read-off' });

  const refused = await reserveReading(deps, context, caller);
  if (refused !== null) return err(refused);

  let prepared: Result<Buffer, LabelPhotoRefusal>;
  try {
    prepared = await deps.labelPhotos.prepare(photo.value);
  } catch {
    return err({ code: 'file.unreadable' });
  }
  if (!prepared.ok) return err({ code: prepared.error });

  const answer = await deps.labelModel.read(
    context,
    caller.sellerId,
    {
      system: LABEL_READ_INSTRUCTIONS,
      photoBase64: prepared.value.toString('base64'),
      question: labelReadQuestion(allergens.value),
      maxOutputTokens: LABEL_READ_MAX_OUTPUT_TOKENS,
    },
    LABEL_READ_TIMEOUT_MS,
  );
  if (!answer.ok) {
    if (answer.failure === 'not-configured') return err({ code: 'food-label.read-off' });
    if (answer.failure === 'over-budget') return err({ code: 'food-label.paused' });
    return err({ code: 'food-label.failed' });
  }
  const draft = labelDraftOf(
    answer.text,
    allergens.value.map((allergen) => allergen.code),
  );
  if (!draft.ok) return err({ code: draft.error });
  return ok({ ...draft.value, promptVersion: LABEL_READ_PROMPT_VERSION });
}
