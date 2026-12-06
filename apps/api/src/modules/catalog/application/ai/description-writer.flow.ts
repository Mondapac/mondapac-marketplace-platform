import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isActingAsSession } from '../acting-as';
import {
  draftText,
  guardDraft,
  type DraftSentence,
} from '../../domain/description-writer/draft-guard';
import {
  WRITER_MAX_OUTPUT_TOKENS,
  WRITER_PROMPT_VERSION,
  WRITER_TIMEOUT_MS,
  writerFacts,
  writerInput,
  writerInstructions,
} from '../../domain/description-writer/writer-prompt';
import {
  parseWriterRequest,
  type WriterFieldIssue,
  type WriterRequest,
} from '../../domain/description-writer/writer-request';
import {
  ADMIN_AI_DRAFT_LIMITS,
  MARKET_AI_DRAFT_LIMITS,
  SELLER_AI_DRAFT_LIMITS,
  rateVerdict,
  type RateLimit,
} from '../../domain/rate-limits';
import type { AiListingSuggestionRepository } from '../ports/ai-listing-suggestion.repository';
import type { ClaimTextMatcher } from '../ports/claim-text-matcher';
import type { ProductRepository } from '../ports/product.repository';
import { fingerprintOf } from './suggestion-fingerprint';
import { MAX_MATCH_TEXTS } from '../ports/claim-text-matcher';
import type {
  DescriptionWriterModel,
  DescriptionWriterSwitches,
  MarketDayCalendar,
} from '../ports/description-writer';
import type { RateCounterKeys } from '../ports/rate-counter-keys';
import type { RateCounterRepository } from '../ports/rate-counter.repository';

export interface DescriptionWriterDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly counters: RateCounterRepository;
  readonly counterKeys: RateCounterKeys;
  readonly clock: Clock;
  readonly matcher: ClaimTextMatcher;
  readonly model: DescriptionWriterModel;
  readonly switches: DescriptionWriterSwitches;
  readonly calendar: MarketDayCalendar;
  /** Who may write for the product (the seller's own, or a platform product for an admin). */
  readonly products: Pick<ProductRepository, 'findById'>;
  /** Where the draft's fingerprints are kept for the review provenance (13.1 R6). */
  readonly aiSuggestions: Pick<AiListingSuggestionRepository, 'add'>;
  readonly ids: IdGenerator;
}

/** Who asks: a seller's account for its own product, or an admin for a platform product. */
export type WriterCaller =
  | {
      readonly kind: 'seller';
      readonly accountId: Id<'Account'>;
      readonly sellerId: Id<'Seller'>;
    }
  | { readonly kind: 'admin'; readonly accountId: Id<'Account'> };

export interface WriterAvailability {
  readonly available: boolean;
  /** The Market's zone, for "They reset at midnight <zone> time." */
  readonly resetZone: string;
}

export interface WriterDraft {
  /** Plain text: sentences, paragraphs split by a blank line. Never markup. */
  readonly text: string;
  /** How many sentences the server left out, and why. */
  readonly leftOut: { readonly certification: number; readonly other: number };
  readonly promptVersion: string;
}

export type WriterFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.acting-as-refused' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: readonly WriterFieldIssue[] }
  /** Not a product the caller may write for: another seller's, a seller's for an admin, unknown. */
  | { readonly code: 'product.not-found' }
  /** The writer is off for the Market or the seller, or no model is set: the button is hidden. */
  | { readonly code: 'ai.writer-off' }
  /** Today's drafts are used up; they come back at the Market's next midnight. */
  | {
      readonly code: 'ai.limit-reached';
      readonly retryAfterSeconds: number;
      readonly resetZone: string;
    }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  /** The provider failed, timed out or stopped early, or the claim check could not run. */
  | { readonly code: 'ai.writer-failed' }
  /** Every sentence of the draft was left out. */
  | {
      readonly code: 'ai.draft-withheld';
      readonly leftOut: { readonly certification: number; readonly other: number };
    };

const logger = new Logger('DescriptionWriter');

/** The caller as the access rule already admitted it, or null (wrong population, no seller). */
export function writerCallerOf(
  context: CallContext,
  kind: WriterCaller['kind'],
): WriterCaller | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated') return null;
  if (kind === 'admin') {
    return actor.population === 'admin' ? { kind: 'admin', accountId: actor.accountId } : null;
  }
  if (actor.population !== 'seller' || actor.sellerId === null) return null;
  return { kind: 'seller', accountId: actor.accountId, sellerId: actor.sellerId };
}

/**
 * Both switches and the model (ADR-0019 decision 7, R8): the Market's switch, the seller's switch
 * for a seller, and a usable route from the Market's list for the write task type (no list: off,
 * G4d1). Any error is off.
 */
async function writerOn(
  deps: DescriptionWriterDependencies,
  context: CallContext,
  caller: WriterCaller,
): Promise<boolean> {
  try {
    const market = await deps.switches.market(context);
    if (!market.enabled) return false;
    // The gateway evaluates the rest: audience, acting-as, kill switch, the seller's switch, route.
    return await deps.model.available(context, caller);
  } catch {
    return false;
  }
}

/** Whether the writer may be offered now: the panel hides "Write with AI" when not. */
export async function writerAvailability(
  deps: DescriptionWriterDependencies,
  context: CallContext,
  kind: WriterCaller['kind'],
): Promise<Result<WriterAvailability, WriterFailure>> {
  const caller = writerCallerOf(context, kind);
  if (caller === null) return err({ code: 'access.denied' });
  const resetZone = deps.calendar.zoneOf(context.market);
  // No AI in an acting-as session (R3): the button is simply not offered there.
  if (isActingAsSession(context.actor)) return ok({ available: false, resetZone });
  return ok({ available: await writerOn(deps, context, caller), resetZone });
}

/**
 * Counts one draft, in two steps: the caller's counters first, and the Market's ceiling only when
 * those allowed it, so a caller refused by its own limits never counts on the Market (Hassan M3).
 * The day counters are keyed with the Market's date, so they end at the Market's midnight before
 * their 25-hour window does; a used-up day says how long until that midnight. A store that cannot
 * count is `access.unavailable` (no free call).
 */
async function reserveDraft(
  deps: DescriptionWriterDependencies,
  context: CallContext,
  caller: WriterCaller,
): Promise<WriterFailure | null> {
  const { market } = context;
  const now = deps.clock.now();
  const day = deps.calendar.dayOf(market, now);
  const subjectOf = (limit: RateLimit): string => {
    if (limit.kind === 'ai-suggest.seller.day' && caller.kind === 'seller') {
      return `${caller.sellerId}|${day}`;
    }
    if (limit.kind === 'ai-suggest.account.day') return `${caller.accountId}|${day}`;
    // The Market's ceiling: one counter for everyone in the Market (the key carries the Market).
    if (limit.kind === 'ai-suggest.market.day') return day;
    return caller.accountId;
  };
  const reserve = async (limits: readonly RateLimit[]): Promise<WriterFailure | null> => {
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
    // A day counter over its limit lasts until the Market's midnight; otherwise it is the burst cap.
    const dayUsedUp = limits.some(
      (limit) =>
        limit.kind.endsWith('.day') &&
        (reserved.value.find((r) => r.kind === limit.kind)?.count ?? 0) > limit.limit,
    );
    if (dayUsedUp) {
      const midnight = deps.calendar.nextMidnight(market, now);
      return {
        code: 'ai.limit-reached',
        retryAfterSeconds: Math.max(1, Math.ceil(now.until(midnight).total({ unit: 'seconds' }))),
        resetZone: deps.calendar.zoneOf(market),
      };
    }
    return { code: 'request.throttled', retryAfterSeconds: verdict.retryAfterSeconds };
  };
  try {
    const own = await reserve(
      caller.kind === 'seller' ? SELLER_AI_DRAFT_LIMITS : ADMIN_AI_DRAFT_LIMITS,
    );
    if (own !== null) return own;
    return await reserve(MARKET_AI_DRAFT_LIMITS);
  } catch {
    return { code: 'access.unavailable' };
  }
}

/**
 * One draft (AIS-03; catalog design 13.1 as changed for the modal). Order: who (population, not
 * acting-as), the body, both switches and the model, the product (the caller's own), the limit,
 * then the model call outside any unit of work, then the guard and the Market's claim vocabulary on
 * every kept sentence, then the draft's fingerprints stored with the product (13.1 R6; hashes only,
 * never the text). No domain record changes (R4): the panel puts the text into the field only on
 * "Use text", and it is saved only with the form, through the same server claim refusal as typed
 * text. The log carries codes and counts only, never a text.
 */
export async function writeDescriptionDraft(
  deps: DescriptionWriterDependencies,
  context: CallContext,
  kind: WriterCaller['kind'],
  body: unknown,
): Promise<Result<WriterDraft, WriterFailure>> {
  const result = await draft(deps, context, kind, body);
  logger.log({
    msg: 'catalog.description-writer',
    caller: kind,
    outcome: result.ok ? 'drafted' : result.error.code,
    ...(result.ok ? { leftOut: result.value.leftOut } : {}),
    promptVersion: WRITER_PROMPT_VERSION,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return result;
}

async function draft(
  deps: DescriptionWriterDependencies,
  context: CallContext,
  kind: WriterCaller['kind'],
  body: unknown,
): Promise<Result<WriterDraft, WriterFailure>> {
  const caller = writerCallerOf(context, kind);
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAsSession(context.actor)) return err({ code: 'access.acting-as-refused' });
  const parsed = parseDraftBody(body);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.error });
  const { productId, request } = parsed.value;

  if (!(await writerOn(deps, context, caller))) return err({ code: 'ai.writer-off' });
  const target = await mayWriteFor(deps, context, caller, productId);
  if (target !== null) return err(target);
  const refused = await reserveDraft(deps, context, caller);
  if (refused !== null) return err(refused);

  const answer = await deps.model.write(
    context,
    caller,
    {
      system: writerInstructions(request.tone, request.length),
      input: writerInput(request),
      maxOutputTokens: WRITER_MAX_OUTPUT_TOKENS,
    },
    WRITER_TIMEOUT_MS,
  );
  if (!answer.ok) {
    return err(
      answer.failure === 'not-configured'
        ? { code: 'ai.writer-off' }
        : { code: 'ai.writer-failed' },
    );
  }

  const guarded = guardDraft(answer.text, writerFacts(request));
  // The Market's claim vocabulary on each kept sentence (CAT-41 terms of every type and locale).
  // A matcher that cannot answer, or answers in another shape, means no draft (fail closed).
  const kept: DraftSentence[] = [];
  let certification = guarded.leftOut.certification;
  for (let from = 0; from < guarded.sentences.length; from += MAX_MATCH_TEXTS) {
    const batch = guarded.sentences.slice(from, from + MAX_MATCH_TEXTS);
    let matches;
    try {
      matches = await deps.matcher.match(
        context,
        batch.map((sentence) => ({ locale: 'en', text: sentence.text })),
      );
    } catch {
      return err({ code: 'ai.writer-failed' });
    }
    if (!matches.ok || !Array.isArray(matches.value) || matches.value.length !== batch.length) {
      return err({ code: 'ai.writer-failed' });
    }
    for (const [index, sentence] of batch.entries()) {
      const hits: unknown = matches.value[index];
      if (!Array.isArray(hits)) return err({ code: 'ai.writer-failed' });
      if (hits.length > 0) certification += 1;
      else kept.push(sentence);
    }
  }
  const leftOut = { certification, other: guarded.leftOut.other };
  if (kept.length === 0) return err({ code: 'ai.draft-withheld', leftOut });
  const text = draftText(kept);
  // The fingerprints are kept before the text is handed out (13.1 R6): a draft whose record
  // cannot be written is not given, so no AI text can reach a submit unlabelled (fail closed).
  try {
    const stored = await deps.unitOfWork.run(context.market, async () => {
      await deps.aiSuggestions.add(context.market, {
        id: deps.ids.next<'AiListingSuggestion'>(),
        productId,
        field: 'description',
        fingerprint: fingerprintOf(text),
        promptVersion: WRITER_PROMPT_VERSION,
        createdAt: deps.clock.now(),
      });
      return ok(null);
    });
    if (!stored.ok) return err({ code: 'ai.writer-failed' });
  } catch {
    return err({ code: 'ai.writer-failed' });
  }
  return ok({ text, leftOut, promptVersion: WRITER_PROMPT_VERSION });
}

/**
 * The body: `productId` (required; never reaches the model) and the writer's own closed request.
 * Issues of both are answered together.
 */
function parseDraftBody(
  body: unknown,
): Result<
  { readonly productId: Id<'Product'>; readonly request: WriterRequest },
  readonly WriterFieldIssue[]
> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err([{ path: '', code: 'type' }]);
  }
  const { productId: rawId, ...rest } = body as Record<string, unknown>;
  const issues: WriterFieldIssue[] = [];
  let productId: Id<'Product'> | null = null;
  if (rawId === undefined || rawId === null) issues.push({ path: 'productId', code: 'required' });
  else if (typeof rawId !== 'string') issues.push({ path: 'productId', code: 'type' });
  else {
    const id = parseId<'Product'>(rawId);
    if (id.ok) productId = id.value;
    else issues.push({ path: 'productId', code: 'format' });
  }
  const request = parseWriterRequest(rest);
  if (!request.ok) issues.push(...request.error);
  if (issues.length > 0 || productId === null || !request.ok) return err(issues);
  return ok({ productId, request: request.value });
}

/**
 * A seller writes only for their own SELLER product, an admin only for a PLATFORM product (CAT-43);
 * anything else, unknown ids included, is one byte-identical `product.not-found`. Checked before
 * the limit is counted and before any model call.
 */
async function mayWriteFor(
  deps: DescriptionWriterDependencies,
  context: CallContext,
  caller: WriterCaller,
  productId: Id<'Product'>,
): Promise<WriterFailure | null> {
  try {
    const found = await deps.unitOfWork.run(
      context.market,
      async () => ok(await deps.products.findById(context.market, productId)),
      { readOnly: true },
    );
    if (!found.ok) return { code: 'access.unavailable' };
    const product = found.value;
    if (product === null) return { code: 'product.not-found' };
    const { scope, ownerSellerId } = product.state;
    const allowed =
      caller.kind === 'admin'
        ? scope === 'PLATFORM'
        : scope === 'SELLER' && ownerSellerId === caller.sellerId;
    return allowed ? null : { code: 'product.not-found' };
  } catch {
    return { code: 'access.unavailable' };
  }
}
