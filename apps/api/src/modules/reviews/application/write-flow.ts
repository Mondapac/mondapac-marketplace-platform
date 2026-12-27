import { blockedWordCategorySignal } from '../domain/blocked-word-flag';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  disputeState,
  ILLNESS_DISPUTED,
  mentionsIllness,
  SAME_TEXT_EDIT,
  TEXT_EDIT,
} from '../domain/disputed-illness';
import { evaluateEligibility } from '../domain/eligibility';
import { validateQuickTags, type QuickTagRules } from '../domain/quick-tags';
import {
  isEditableStatus,
  isWithinEditWindow,
  isWithinReviewWindow,
  validateProductReviewInput,
  validateSellerRatingInput,
  type ContentField,
  type FieldProblem,
  type ProductReviewContent,
  type ReviewStatus,
} from '../domain/rules';
import {
  BURST_MIN_ACCOUNTS,
  BURST_SIGNAL,
  BURST_WINDOW_HOURS,
  fastDeliverySignals,
  overlapSignals,
} from '../domain/seller-overlap';
import { checkText, type TextRules } from '../domain/text-checks';
import { buyerAccountId } from './caller';
import {
  recordAuthorDispute,
  recordAuthorUpdate,
  recordDeliveryProblem,
  recordHeld,
  recordPublished,
  recordSellerAlert,
} from './review-events';
import { activeSettings } from './market-switch';
import type {
  NewModerationAction,
  NewSignal,
  ProductReviewRecord,
  SellerRatingRecord,
} from './ports/review.repository';
import type { PublishMode, ReviewsSettings } from './ports/reviews-policy';
import { deliveredPurchases, lookbackSince } from './purchases';
import type { ReviewsFailure } from './failures';
import type { ReviewsDependencies } from './reviews-dependencies';
import {
  ownReviewView,
  ownSellerRatingView,
  type OwnReviewView,
  type OwnSellerRatingView,
} from './views';

// The buyer's writes (owner decisions N1, N2, N4, N5): submit a product review, edit it, delete it,
// and rate a seller order. Order of work in every use case: the caller and the input first, the
// switch, then eligibility asked of ordering and catalog (facade calls, never inside a unit), then
// ONE read-write unit that re-checks the switch, applies the daily limit and writes. The text of a
// review is never logged, audited, evented or put in a signal or a failure.

const DAY_HOURS = 24;

const denied = err({ code: 'access.denied' } as const);

const invalid = (fields: readonly FieldProblem[]) =>
  err({ code: 'validation.failed', fields } as const);

/** The status a text earns: a clean text publishes at once, any signal holds it for a human. */
export const statusForSignals = (signals: readonly string[]): ReviewStatus =>
  signals.length === 0 ? 'published' : 'held';

/**
 * Whether the Market's publish mode holds this review whatever the checks say (reviews v2 phase
 * 0): `hold-all` holds every review, `hold-text` every review with a title or a text. Never by its
 * stars: the same rule for every rating.
 */
export const heldByPublishMode = (
  mode: PublishMode,
  content: { readonly title: string | null; readonly body: string | null },
): boolean =>
  mode === 'hold-all' || (mode === 'hold-text' && (content.title ?? content.body) !== null);

/**
 * The text signals with, beside `profanity`, one signal per category of the blocked words the text
 * holds (unified blocked words phase 4), so the moderator's flag names the category.
 */
export function withBlockedWordCategories(
  deps: Pick<ReviewsDependencies, 'blockedWordCategories'>,
  context: CallContext,
  content: { readonly title: string | null; readonly body: string | null },
  signals: readonly string[],
): readonly string[] {
  const categories = deps.blockedWordCategories;
  if (categories === undefined || !signals.includes('profanity')) return signals;
  const text = [content.title, content.body].filter((part): part is string => part !== null);
  const codes = categories
    .categoriesIn(context, text.join('\n'))
    .map(blockedWordCategorySignal)
    .filter((code): code is string => code !== null);
  return [...signals, ...codes];
}

export function signalsOf(
  deps: ReviewsDependencies,
  subject: NewSignal['subject'],
  subjectId: NewSignal['subjectId'],
  codes: readonly string[],
  at: Temporal.Instant,
): NewSignal[] {
  return codes.map((code) => ({
    id: deps.ids.next<'ReviewSignal'>(),
    subject,
    subjectId,
    code,
    at,
  }));
}

export function logStatus(
  deps: ReviewsDependencies,
  review: Pick<ProductReviewRecord, 'id'>,
  action: NewModerationAction['action'],
  reasonCode: string,
  from: ReviewStatus | null,
  to: ReviewStatus,
  at: Temporal.Instant,
): NewModerationAction {
  return {
    id: deps.ids.next<'ModerationAction'>(),
    reviewId: review.id,
    // Never the author: the log is insert-only, so an account id here could not be dropped when
    // the account is deleted (N11). The action code says who acted; moderators (package 2) are
    // the only actors with an id.
    actorAccountId: null,
    action,
    reasonCode,
    fromStatus: from,
    toStatus: to,
    at,
  };
}

/**
 * The same-address and same-payment-fingerprint signals for one purchase (package 5). They only
 * raise a code: a source that cannot say, or throws, raises none, because it must never stop an
 * honest buyer. Facade-backed, so asked outside any unit. Nothing compared is kept.
 */
async function overlapCodes(
  deps: ReviewsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  purchase: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: Id<'SellerOrder'> },
): Promise<readonly string[]> {
  try {
    const answers = await deps.overlap.answersFor(context, {
      accountId,
      sellerId: purchase.sellerId,
      sellerOrderId: purchase.sellerOrderId,
    });
    return answers === null ? [] : overlapSignals(answers);
  } catch {
    return [];
  }
}

/**
 * The author's own writes in the last 24 hours: counted in the insert-only log (submits, edits,
 * deletes) plus seller ratings, so delete-and-resubmit and edits are limited too. The account's
 * lock (`reviews.lock-account`) is taken before the count and held to the end of the unit, so
 * parallel requests of one account cannot overshoot the limit.
 */
export async function overDailyLimit(
  deps: ReviewsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  now: Temporal.Instant,
  settings: ReviewsSettings,
): Promise<boolean> {
  // The lock first: a parallel write of this account waits here, then counts what this one wrote.
  await deps.reviews.lockAccount(context.market, accountId);
  const recent = await deps.reviews.countSubmissionsSince(
    context.market,
    accountId,
    now.subtract({ hours: DAY_HOURS }),
  );
  return recent >= settings.maxSubmissionsPerAccountPerDay;
}

/**
 * The Market's text rules with its live blocked words (reviews v2 phase 0, PR 1b; unified blocked
 * words phase 2): the words of every category that acts in reviews, any language, since a review may
 * mix languages. The live list is the whole list: the Market file's starter words are in it once
 * seeded (and settings answers the Market file's list until then), so an admin can remove one (owner
 * decision Q1). Read through the settings facade, so before the unit opens; unreadable words fail
 * closed (unavailable).
 */
export async function textRulesWithWords(
  deps: Pick<ReviewsDependencies, 'settings'>,
  context: CallContext,
  settings: ReviewsSettings,
): Promise<TextRules | null> {
  const words = await deps.settings.blockedWords(context);
  if (words === null) return null;
  return { ...settings.textRules, blockedTerms: words };
}

function resolveLocale(
  settings: ReviewsSettings,
  locale: unknown,
): { ok: true; value: string } | { ok: false; issue: FieldProblem } {
  if (locale === undefined || locale === null) return { ok: true, value: settings.defaultLocale };
  if (typeof locale !== 'string' || !settings.supportedLocales.includes(locale)) {
    return { ok: false, issue: { path: 'locale', code: 'value' } };
  }
  return { ok: true, value: locale };
}

// ---- submit -----------------------------------------------------------------------------------

export interface SubmitReviewInput {
  readonly productId?: unknown;
  readonly rating?: unknown;
  readonly title?: unknown;
  readonly body?: unknown;
  readonly anonymous?: unknown;
  readonly locale?: unknown;
  /** Quick tag codes (reviews v2 phase 3). */
  readonly tags?: unknown;
}

export interface SubmittedReview {
  /**
   * `created`: a new review; `resubmitted`: the author had deleted theirs and wrote a new one;
   * `purchase-recorded`: the product was already reviewed and this later purchase only moved the
   * "Bought from" label and date (the content of the request is not used; edit with PATCH).
   */
  readonly outcome: 'created' | 'resubmitted' | 'purchase-recorded';
  readonly review: OwnReviewView;
}

export async function submitProductReview(
  deps: ReviewsDependencies,
  context: CallContext,
  input: SubmitReviewInput,
): Promise<Result<SubmittedReview, ReviewsFailure>> {
  const accountId = buyerAccountId(context);
  if (accountId === null) return denied;
  const switched = await activeSettings(deps, context, 'write');
  if (!switched.ok) return switched;
  const settings = switched.value;
  if (!settings.productReviews) return err({ code: 'reviews.disabled' } as const);

  const problems: FieldProblem[] = [];
  const productId =
    typeof input?.productId === 'string' ? parseId<'Product'>(input.productId) : null;
  if (productId === null || !productId.ok) problems.push({ path: 'productId', code: 'format' });
  const content = validateProductReviewInput(input, settings);
  if (!content.ok) problems.push(...content.error);
  const tags = validateQuickTags(input?.tags, quickTagRules(settings));
  if (!tags.ok) problems.push(...tags.error);
  const locale = resolveLocale(settings, input?.locale);
  if (!locale.ok) problems.push(locale.issue);
  if (
    problems.length > 0 ||
    productId === null ||
    !productId.ok ||
    !content.ok ||
    !tags.ok ||
    !locale.ok
  ) {
    return invalid(problems);
  }

  // Eligibility: asked of ordering (delivered seller orders) and catalog (offer to product).
  const now = deps.clock.now();
  const purchases = await deliveredPurchases(
    deps,
    context,
    { since: lookbackSince(now, settings) },
    true,
    settings,
  );
  if (!purchases.ok) return purchases;
  const eligibility = evaluateEligibility(
    purchases.value.candidates,
    productId.value,
    now,
    settings.reviewWindowDays,
  );
  if (eligibility.kind === 'not-eligible') return err({ code: 'reviews.not-eligible' });
  if (eligibility.kind === 'window-closed') return err({ code: 'reviews.window-closed' });
  const purchase = eligibility.purchase;

  if (await deps.affinity.isTiedToSeller(context, accountId, purchase.sellerId)) {
    return err({ code: 'reviews.own-store' });
  }
  const textRules = await textRulesWithWords(deps, context, settings);
  if (textRules === null) return err({ code: 'reviews.unavailable' } as const);

  // A text hit or an overlap with the seller holds the review for a human (design section 6: it
  // is not in the average until looked at). An overlap never refuses the review.
  const baseSignals = [
    ...withBlockedWordCategories(deps, context, content.value, checkText(content.value, textRules)),
    ...(await overlapCodes(deps, context, accountId, purchase)),
    ...fastDeliverySignals(purchase.paidAt, purchase.deliveredAt),
  ];
  const baseStatus: ReviewStatus = heldByPublishMode(settings.publishMode, content.value)
    ? 'held'
    : statusForSignals(baseSignals);

  return deps.unitOfWork.run<SubmittedReview, ReviewsFailure>(context.market, async () => {
    // Many first-time reviewers of one seller in a day holds the new review for a moderator (a
    // signal, never a refusal). Counted in the unit, from this module's own tables.
    const firstTimers = await deps.reviews.countFirstTimeReviewersOfSeller(
      context.market,
      purchase.sellerId,
      now.subtract({ hours: BURST_WINDOW_HOURS }),
      accountId,
      BURST_MIN_ACCOUNTS + 1,
    );
    const bursting = firstTimers >= BURST_MIN_ACCOUNTS;
    // The admins are told once, by the review that reaches the limit, not by every one after it.
    if (firstTimers === BURST_MIN_ACCOUNTS) {
      await recordSellerAlert(deps, context, purchase.sellerId, 'burst', now);
    }
    const signals = bursting ? [...baseSignals, BURST_SIGNAL] : baseSignals;
    const status: ReviewStatus = bursting ? 'held' : baseStatus;
    // A buyer at the limit still gets the real answer for a review that exists (N3): the limit
    // applies only when this call would write a new review or restart a deleted one.
    const existing0 = await deps.reviews.findOwnProductReview(
      context.market,
      accountId,
      productId.value,
    );
    if (
      existing0 !== null &&
      existing0.status === 'deleted-by-author' &&
      (await deps.reviews.wasDeletedAfterModeration(context.market, existing0.id))
    ) {
      // Deleting after a moderator hid or removed it is not a way round moderation.
      return err({ code: 'reviews.already-reviewed' } as const);
    }
    if (
      (existing0 === null || existing0.status === 'deleted-by-author') &&
      (await overDailyLimit(deps, context, accountId, now, settings))
    ) {
      return err({ code: 'reviews.rate-limited' } as const);
    }

    const fresh: ProductReviewRecord = {
      id: deps.ids.next<'ProductReview'>(),
      accountId,
      productId: productId.value,
      offerId: purchase.offerId,
      sellerId: purchase.sellerId,
      lastSellerOrderId: purchase.sellerOrderId,
      rating: content.value.rating,
      title: content.value.title,
      body: content.value.body,
      locale: locale.value,
      anonymous: content.value.anonymous,
      status,
      createdAt: now,
      editedAt: null,
      publishedAt: status === 'published' ? now : null,
      deletedAt: null,
      lastPurchaseAt: purchase.deliveredAt,
      tags: tags.value,
    };

    // The common path: no review yet. Two concurrent submits both reach the insert; the unique
    // key lets one win and the other fall through to the existing-row path below.
    if (existing0 === null) {
      if (await deps.reviews.insertProductReviewIfAbsent(context.market, fresh)) {
        await afterWrite(deps, context, fresh, null, signals, 'submitted', 'publish', now);
        return ok({ outcome: 'created', review: ownReviewView(fresh, settings.editWindowDays) });
      }
    }
    const existing =
      existing0 ??
      (await deps.reviews.findOwnProductReview(context.market, accountId, productId.value));
    if (existing === null) return err({ code: 'reviews.already-reviewed' } as const);

    if (existing.status === 'deleted-by-author') {
      // The author deleted their review and writes a new one: the row starts over.
      // Deleting a review that waits for the check of a dispute does not go round it.
      const log = await deps.reviews.findForModeration(context.market, existing.id);
      const disputed =
        settings.hideDisputedIllness &&
        // Another shop's review now: that shop has disputed nothing.
        fresh.sellerId === existing.sellerId &&
        mentionsIllness(fresh, settings.illnessTerms) &&
        disputeState(log?.history ?? []) === 'waiting';
      const revived: ProductReviewRecord = {
        ...fresh,
        id: existing.id,
        ...(disputed
          ? {
              status: 'held',
              publishedAt: null,
              checkDueAt: now.add({ hours: settings.disputedIllnessCheckHours }),
            }
          : {}),
      };
      if (
        (await deps.reviews.saveProductReview(context.market, revived, 'deleted-by-author')) ===
        'stale'
      ) {
        return err({ code: 'reviews.already-reviewed' } as const);
      }
      // A new text starts over: the shop's reply was to the deleted one, so it leaves (history).
      await deps.reviews.supersedeReplies(context.market, existing.id, null);
      await afterWrite(
        deps,
        context,
        revived,
        'deleted-by-author',
        signals,
        disputed ? ILLNESS_DISPUTED : 'submitted',
        'publish',
        now,
      );
      return ok({
        outcome: 'resubmitted',
        review: ownReviewView(revived, settings.editWindowDays),
      });
    }

    // A review exists. A later purchase of the product moves its "Bought from" label and date.
    if (purchase.deliveredAt.epochMilliseconds > existing.lastPurchaseAt.epochMilliseconds) {
      const moved: ProductReviewRecord = {
        ...existing,
        offerId: purchase.offerId,
        sellerId: purchase.sellerId,
        lastSellerOrderId: purchase.sellerOrderId,
        lastPurchaseAt: purchase.deliveredAt,
      };
      if (
        (await deps.reviews.saveProductReview(context.market, moved, existing.status)) === 'saved'
      ) {
        // The review now says "Bought from" another shop: the earlier shop's reply is cleared, so
        // the new shop never reads or edits it and can write its own (package 4a).
        if (purchase.sellerId !== existing.sellerId) {
          await deps.reviews.supersedeReplies(context.market, existing.id, purchase.sellerId);
        }
        const photos = await deps.photos.listActiveForReviews(context.market, [moved.id]);
        return ok({
          outcome: 'purchase-recorded',
          review: ownReviewView(moved, settings.editWindowDays, null, photos.get(moved.id)),
        });
      }
    }
    return err({ code: 'reviews.already-reviewed' } as const);
  });
}

/** The log row, the signals and the summary refresh that follow a new or restarted review. */
async function afterWrite(
  deps: ReviewsDependencies,
  context: CallContext,
  review: ProductReviewRecord,
  from: ReviewStatus | null,
  signals: readonly string[],
  reasonCode: string,
  publishAction: NewModerationAction['action'],
  now: Temporal.Instant,
): Promise<void> {
  const disputed = reasonCode === ILLNESS_DISPUTED;
  const held = disputed ? 'hold' : 'auto-hold';
  await deps.reviews.appendModerationAction(
    context.market,
    logStatus(
      deps,
      review,
      review.status === 'held' ? held : publishAction,
      review.status === 'held' && !disputed ? 'auto-check' : reasonCode,
      from,
      review.status,
      now,
    ),
  );
  if (signals.length > 0) {
    await deps.reviews.appendSignals(
      context.market,
      signalsOf(deps, 'product-review', review.id, signals, now),
    );
  }
  if (review.status === 'held') {
    await recordHeld(deps, context, review, now);
    // Reviews v2 phase 5: the buyer's account keeps a notice that the review waits for a check.
    if (disputed) await recordAuthorDispute(deps, context, review, now);
    else await recordAuthorUpdate(deps, context, review, 'held', now);
  } else if (review.status === 'published') await recordPublished(deps, context, review, now);
  await deps.reviews.rebuildSummaries(
    context.market,
    { products: [review.productId], sellers: [] },
    now,
  );
}

// ---- edit -------------------------------------------------------------------------------------

export interface EditReviewInput {
  readonly reviewId?: unknown;
  readonly rating?: unknown;
  readonly title?: unknown;
  readonly body?: unknown;
  readonly anonymous?: unknown;
  /** Quick tag codes (reviews v2 phase 3); sent, they replace the stored ones. */
  readonly tags?: unknown;
}

export async function editProductReview(
  deps: ReviewsDependencies,
  context: CallContext,
  input: EditReviewInput,
): Promise<Result<OwnReviewView, ReviewsFailure>> {
  const accountId = buyerAccountId(context);
  if (accountId === null) return denied;
  const switched = await activeSettings(deps, context, 'write');
  if (!switched.ok) return switched;
  const settings = switched.value;
  if (!settings.productReviews) return err({ code: 'reviews.disabled' } as const);

  const reviewId =
    typeof input?.reviewId === 'string' ? parseId<'ProductReview'>(input.reviewId) : null;
  if (reviewId === null || !reviewId.ok) return err({ code: 'reviews.not-found' });
  const changed = ['rating', 'title', 'body', 'anonymous'].filter(
    (key) => (input as Record<string, unknown>)[key] !== undefined,
  );
  const tagsSent = input?.tags !== undefined;
  if (changed.length === 0 && !tagsSent) return invalid([{ path: '', code: 'empty' }]);
  // Tags sent replace the stored ones and meet today's offered tags; not sent, they stay as they
  // are (also a tag the Market no longer offers, which readers then no longer see).
  const tags = tagsSent ? validateQuickTags(input.tags, quickTagRules(settings)) : null;
  if (tags !== null && !tags.ok) return invalid(tags.error);
  const textRules = await textRulesWithWords(deps, context, settings);
  if (textRules === null) return err({ code: 'reviews.unavailable' } as const);

  const now = deps.clock.now();
  return deps.unitOfWork.run<OwnReviewView, ReviewsFailure>(context.market, async () => {
    const existing = await deps.reviews.findOwnProductReviewById(
      context.market,
      accountId,
      reviewId.value,
    );
    if (existing === null || existing.status === 'deleted-by-author') {
      return err({ code: 'reviews.not-found' } as const);
    }
    if (!isEditableStatus(existing.status)) return err({ code: 'reviews.not-editable' } as const);
    if (!isWithinEditWindow(existing.createdAt, now, settings.editWindowDays)) {
      return err({ code: 'reviews.edit-window-closed' } as const);
    }
    if (await overDailyLimit(deps, context, accountId, now, settings)) {
      return err({ code: 'reviews.rate-limited' } as const);
    }

    // The request overlays the stored content; null clears a title or a body.
    const merged: Record<string, unknown> = {
      rating: existing.rating,
      title: existing.title,
      body: existing.body,
      anonymous: existing.anonymous,
    };
    for (const key of changed) merged[key] = (input as Record<string, unknown>)[key];
    // The rules that refuse what was sent apply to the fields this edit sets (PR 1b): a title
    // written before titles were switched off stays when only the rating changes.
    const sent = new Set(changed.filter((key): key is ContentField => key !== 'rating'));
    const content = validateProductReviewInput(merged, settings, sent);
    if (!content.ok) return invalid(content.error);

    const signals = withBlockedWordCategories(
      deps,
      context,
      content.value,
      checkText(content.value, textRules),
    );
    // A clean edit leaves a held review held (a human releases it); a flagged edit holds it.
    const status: ReviewStatus =
      signals.length > 0 ||
      existing.status === 'held' ||
      heldByPublishMode(settings.publishMode, content.value)
        ? 'held'
        : 'published';
    const edited: ProductReviewRecord = {
      ...existing,
      ...contentColumns(content.value),
      tags: tags === null || !tags.ok ? existing.tags : tags.value,
      status,
      editedAt: now,
      publishedAt: existing.publishedAt ?? (status === 'published' ? now : null),
    };
    if (
      (await deps.reviews.saveProductReview(context.market, edited, existing.status)) === 'stale'
    ) {
      return err({ code: 'reviews.not-editable' } as const);
    }
    await deps.reviews.appendModerationAction(
      context.market,
      logStatus(
        deps,
        edited,
        'author-edit',
        edited.title === existing.title && edited.body === existing.body
          ? SAME_TEXT_EDIT
          : TEXT_EDIT,
        existing.status,
        status,
        now,
      ),
    );
    if (signals.length > 0) {
      await deps.reviews.appendSignals(
        context.market,
        signalsOf(deps, 'product-review', edited.id, signals, now),
      );
    }
    // A flagged edit sends a visible review back to the admins; a held one is already there.
    if (status === 'held' && existing.status !== 'held') {
      await recordHeld(deps, context, edited, now);
      await recordAuthorUpdate(deps, context, edited, 'held', now);
    }
    await deps.reviews.rebuildSummaries(
      context.market,
      { products: [edited.productId], sellers: [] },
      now,
    );
    const photos = await deps.photos.listActiveForReviews(context.market, [edited.id]);
    return ok(ownReviewView(edited, settings.editWindowDays, null, photos.get(edited.id)));
  });
}

/** The Market's quick tag rules as the validator takes them. */
const quickTagRules = (settings: ReviewsSettings): QuickTagRules => ({
  offered: settings.quickTags,
  max: settings.quickTagsMax,
});

const contentColumns = (content: ProductReviewContent) => ({
  rating: content.rating,
  title: content.title,
  body: content.body,
  anonymous: content.anonymous,
});

// ---- delete -----------------------------------------------------------------------------------

export async function deleteProductReview(
  deps: ReviewsDependencies,
  context: CallContext,
  input: { readonly reviewId?: unknown },
): Promise<
  Result<{ readonly id: Id<'ProductReview'>; readonly status: 'deleted-by-author' }, ReviewsFailure>
> {
  const accountId = buyerAccountId(context);
  if (accountId === null) return denied;
  // A buyer may take their own review down while the Market is read-only: a read, not a write.
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;

  const reviewId =
    typeof input?.reviewId === 'string' ? parseId<'ProductReview'>(input.reviewId) : null;
  if (reviewId === null || !reviewId.ok) return err({ code: 'reviews.not-found' });

  const now = deps.clock.now();
  return deps.unitOfWork.run<
    { readonly id: Id<'ProductReview'>; readonly status: 'deleted-by-author' },
    ReviewsFailure
  >(context.market, async () => {
    const existing = await deps.reviews.findOwnProductReviewById(
      context.market,
      accountId,
      reviewId.value,
    );
    if (existing === null) return err({ code: 'reviews.not-found' } as const);
    // Deleting twice is the same answer; a review a moderator hid or removed stays as it is.
    if (existing.status === 'deleted-by-author') {
      return ok({ id: existing.id, status: 'deleted-by-author' } as const);
    }
    // The author may delete at any time (N4), also a review a moderator hid or removed: the text
    // goes, the log keeps the earlier status.
    const deleted: ProductReviewRecord = {
      ...existing,
      title: null,
      body: null,
      tags: [],
      status: 'deleted-by-author',
      deletedAt: now,
    };
    if (
      (await deps.reviews.saveProductReview(context.market, deleted, existing.status)) === 'stale'
    ) {
      return err({ code: 'reviews.not-editable' } as const);
    }
    // Reviews v2 phase 6: the photos go with the text (never served again; the sweep deletes them).
    await deps.photos.markDeleting(context.market, { reviewId: deleted.id }, now);
    await deps.reviews.appendModerationAction(
      context.market,
      logStatus(
        deps,
        deleted,
        'author-delete',
        'author',
        existing.status,
        'deleted-by-author',
        now,
      ),
    );
    await deps.reviews.rebuildSummaries(
      context.market,
      { products: [deleted.productId], sellers: [] },
      now,
    );
    return ok({ id: deleted.id, status: 'deleted-by-author' } as const);
  });
}

// ---- rate a seller order ----------------------------------------------------------------------

export interface RateSellerOrderInput {
  readonly sellerOrderId?: unknown;
  readonly satisfaction?: unknown;
  readonly asDescribed?: unknown;
  readonly arrivedOk?: unknown;
  readonly reasonCode?: unknown;
}

export async function rateSellerOrder(
  deps: ReviewsDependencies,
  context: CallContext,
  input: RateSellerOrderInput,
): Promise<Result<OwnSellerRatingView, ReviewsFailure>> {
  const accountId = buyerAccountId(context);
  if (accountId === null) return denied;
  const switched = await activeSettings(deps, context, 'write');
  if (!switched.ok) return switched;
  const settings = switched.value;
  if (!settings.sellerRatings) return err({ code: 'reviews.disabled' } as const);

  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  if (sellerOrderId === null || !sellerOrderId.ok) {
    return invalid([{ path: 'sellerOrderId', code: 'format' }]);
  }
  // Only the questions the Market asks, and the reasons it offers (PR 1b).
  const content = validateSellerRatingInput(input, settings);
  if (!content.ok) return invalid(content.error);

  const now = deps.clock.now();
  const purchases = await deliveredPurchases(
    deps,
    context,
    { since: lookbackSince(now, settings), sellerOrderId: sellerOrderId.value },
    false,
    settings,
  );
  if (!purchases.ok) return purchases;
  const order = purchases.value.orders.find((o) => o.sellerOrderId === sellerOrderId.value);
  if (order === undefined) return err({ code: 'reviews.not-eligible' });
  if (!isWithinReviewWindow(order.deliveredAt, now, settings.reviewWindowDays)) {
    return err({ code: 'reviews.window-closed' });
  }
  if (await deps.affinity.isTiedToSeller(context, accountId, order.sellerId)) {
    return err({ code: 'reviews.own-store' });
  }
  // A seller rating has no `held` state: an overlap with the seller is recorded as a signal for
  // the admin queue and the rating stays as it is.
  const overlap = [
    ...(await overlapCodes(deps, context, accountId, order)),
    ...fastDeliverySignals(order.paidAt, order.deliveredAt),
  ];

  return deps.unitOfWork.run<OwnSellerRatingView, ReviewsFailure>(context.market, async () => {
    if (await overDailyLimit(deps, context, accountId, now, settings)) {
      return err({ code: 'reviews.rate-limited' } as const);
    }
    const record: SellerRatingRecord = {
      id: deps.ids.next<'SellerRating'>(),
      accountId,
      sellerOrderId: order.sellerOrderId,
      sellerId: order.sellerId,
      satisfaction: content.value.satisfaction,
      asDescribed: content.value.asDescribed,
      arrivedOk: content.value.arrivedOk,
      reasonCode: content.value.reasonCode,
      status: 'published',
      createdAt: now,
    };
    if (!(await deps.reviews.insertSellerRatingIfAbsent(context.market, record))) {
      return err({ code: 'reviews.already-rated' } as const);
    }
    // Only an answered "no": a question the Market did not ask raises nothing.
    if (record.arrivedOk === false) {
      await recordDeliveryProblem(deps, context, record.id, record.sellerId, now);
    }
    if (overlap.length > 0) {
      await deps.reviews.appendSignals(
        context.market,
        signalsOf(deps, 'seller-rating', record.id, overlap, now),
      );
    }
    // The seller summary is not refreshed here: only the repair job writes it, at a coarse
    // interval, so a seller who polls the public endpoint cannot read one rating from one change.
    return ok(ownSellerRatingView(record));
  });
}
