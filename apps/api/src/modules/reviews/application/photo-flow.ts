import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { IMAGE_BUSY_RETRY_SECONDS } from '../../../platform/images/image-pipeline';
import type { ConsumedStepUp } from '../../../platform/authz';
import { REVIEWS_MODERATE_STEP_UP } from '../contracts/step-up';
import { ReviewPhotoRemoved } from '../domain/audit';
import {
  isPhotoRemoveReason,
  isReviewPhotoSize,
  PHOTO_ADDED_REASON,
  PHOTO_REMOVED_REASON,
  PHOTO_SIGNAL,
  PHOTO_SWEEP_BATCH,
  photosLeft,
  REVIEW_PHOTO_MAX_UPLOAD_BYTES,
  reviewPhotoObjectKey,
  type ReviewPhotoSize,
} from '../domain/review-photos';
import { isEditableStatus, isWithinEditWindow, type ReviewStatus } from '../domain/rules';
import { adminAccountId, buyerAccountId } from './caller';
import type { FieldIssue } from './failures';
import { activeSettings } from './market-switch';
import { categoryNamer, detailView, photosOf, type ModerationDetailView } from './moderation-flow';
import type {
  PreparedReviewPhotoRendition,
  ReviewPhotoFiles,
  ReviewPhotoRefusalCode,
} from './ports/review-photo-files';
import type { ProductReviewRecord } from './ports/review.repository';
import type { ReviewsDependencies } from './reviews-dependencies';
import { recordAuthorUpdate, recordHeld } from './review-events';
import { stepUpFailure } from './step-up-failure';
import { ownReviewView, type OwnReviewView } from './views';
import { logStatus, overDailyLimit, signalsOf } from './write-flow';

// Photos on reviews (reviews v2 phase 6). The author adds a photo to their own review, one per
// request (base64 in a JSON body), up to the Market's number; removes one; and the photo is read
// back by the routes that may show it. A photo is scanned and written again by the server before
// it is stored (see the files port), and a review that gains a photo is held for a human: nobody
// but its author and the moderators sees a photo before a moderator has published its review. A
// photo that leaves is marked `deleting` in the unit of the change and the file sweep deletes its
// files. Codes only travel in logs, audits and failures: never a file name or the picture.

/** What the photo flows need besides the reviews ports: the files of the photos. */
export interface ReviewPhotoDependencies extends ReviewsDependencies {
  readonly photoFiles: ReviewPhotoFiles;
}

export type ReviewPhotoFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | { readonly code: 'reviews.disabled' }
  /** The Market does not take photos on reviews (an admin's switch). */
  | { readonly code: 'reviews.photos-disabled' }
  | { readonly code: 'reviews.unavailable'; readonly retryAfterSeconds?: number }
  | { readonly code: 'reviews.not-found' }
  | { readonly code: 'reviews.not-editable' }
  | { readonly code: 'reviews.edit-window-closed' }
  | { readonly code: 'reviews.rate-limited' }
  /** The review already has the Market's number of photos. */
  | { readonly code: 'reviews.photo-limit' }
  | { readonly code: Exclude<ReviewPhotoRefusalCode, 'file.busy'> }
  | { readonly code: 'reviews.not-moderatable' }
  | { readonly code: 'second-factor.required'; readonly actionKey: string }
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string };

/** One rendition as a photo route answers it: always a JPEG the server wrote. */
export interface ReviewPhotoBytes {
  readonly bytes: Buffer;
  readonly contentType: 'image/jpeg';
}

const denied = err({ code: 'access.denied' } as const);
const notFound = err({ code: 'reviews.not-found' } as const);
const invalid = (fields: readonly FieldIssue[]) =>
  err({ code: 'validation.failed', fields } as const);

/** The random public id of a photo: a version 4 UUID made by the database. */
const PUBLIC_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/u;

const parseReviewId = (value: unknown) =>
  typeof value === 'string' ? parseId<'ProductReview'>(value) : null;

const publicIdOf = (value: unknown): string | null =>
  typeof value === 'string' && PUBLIC_ID.test(value) ? value : null;

/** The base64 text of the upload: present, standard base64 and not larger than the cap decoded. */
function uploadBytes(
  body: unknown,
): Result<
  Buffer,
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | { readonly code: 'file.too-large' }
> {
  const fail = (code: string) =>
    err({ code: 'validation.failed', fields: [{ path: 'data', code }] } as const);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] } as const);
  }
  const data = (body as { readonly data?: unknown }).data;
  if (data === undefined || data === null || data === '') return fail('required');
  if (typeof data !== 'string') return fail('type');
  if (data.length > Math.ceil((REVIEW_PHOTO_MAX_UPLOAD_BYTES * 4) / 3) + 4) {
    return err({ code: 'file.too-large' } as const);
  }
  if (data.length % 4 !== 0 || !BASE64.test(data)) return fail('format');
  return ok(Buffer.from(data, 'base64'));
}

/** Whether the author may still change this review: a live status inside the edit window. */
function editableNow(
  review: ProductReviewRecord,
  now: Parameters<typeof isWithinEditWindow>[1],
  editWindowDays: number,
): ReviewPhotoFailure | null {
  if (review.status === 'deleted-by-author') return { code: 'reviews.not-found' };
  if (!isEditableStatus(review.status)) return { code: 'reviews.not-editable' };
  if (!isWithinEditWindow(review.createdAt, now, editWindowDays)) {
    return { code: 'reviews.edit-window-closed' };
  }
  return null;
}

async function removeFiles(deps: ReviewPhotoDependencies, keys: readonly string[]): Promise<void> {
  await Promise.all(keys.map((key) => deps.photoFiles.remove(key).catch(() => undefined)));
}

// ---- the author adds a photo ------------------------------------------------------------------

export interface AddReviewPhotoInput {
  readonly reviewId?: unknown;
  /** The JSON body: `{ data }`, a base64 JPEG, PNG or WebP. */
  readonly body?: unknown;
}

export async function addReviewPhoto(
  deps: ReviewPhotoDependencies,
  context: CallContext,
  input: AddReviewPhotoInput,
): Promise<Result<OwnReviewView, ReviewPhotoFailure>> {
  const accountId = buyerAccountId(context);
  if (accountId === null) return denied;
  const switched = await activeSettings(deps, context, 'write');
  if (!switched.ok) return switched;
  const settings = switched.value;
  if (!settings.productReviews) return err({ code: 'reviews.disabled' });
  if (!settings.photos) return err({ code: 'reviews.photos-disabled' });
  const reviewId = parseReviewId(input?.reviewId);
  if (reviewId === null || !reviewId.ok) return notFound;
  const upload = uploadBytes(input?.body);
  if (!upload.ok) return upload;

  // A cheap read first, so a review that cannot take a photo never costs a scan and a decode.
  const now = deps.clock.now();
  const before = await deps.unitOfWork.run<null, ReviewPhotoFailure>(
    context.market,
    async () => {
      const review = await deps.reviews.findOwnProductReviewById(
        context.market,
        accountId,
        reviewId.value,
      );
      if (review === null) return notFound;
      const refused = editableNow(review, now, settings.editWindowDays);
      if (refused !== null) return err(refused);
      const current = (await photosOf(deps, context, review.id)).length;
      if (photosLeft(settings.photosMax, current) === 0) {
        return err({ code: 'reviews.photo-limit' } as const);
      }
      return ok(null);
    },
    { readOnly: true },
  );
  if (!before.ok) return before;

  const prepared = await deps.photoFiles.prepare(upload.value);
  if (!prepared.ok) {
    // Too many pictures are in flight: a 503 with a short wait, before anything is stored.
    return prepared.error.code === 'file.busy'
      ? err({ code: 'reviews.unavailable', retryAfterSeconds: IMAGE_BUSY_RETRY_SECONDS })
      : err({ code: prepared.error.code });
  }
  const large = prepared.value.find((rendition) => rendition.size === 'large');
  const thumb = prepared.value.find((rendition) => rendition.size === 'thumb');
  if (large === undefined || thumb === undefined) return err({ code: 'file.unreadable' });

  // The files first, under keys built from a fresh id; the row in the unit below. A unit that
  // does not commit removes them again.
  const photoId = deps.ids.next<'ReviewPhoto'>();
  const written: string[] = [];
  const keyOf = (size: ReviewPhotoSize) =>
    reviewPhotoObjectKey(context.market.marketId, photoId, size);
  try {
    for (const rendition of [large, thumb] as readonly PreparedReviewPhotoRendition[]) {
      const key = keyOf(rendition.size);
      await deps.photoFiles.put(key, rendition.bytes);
      written.push(key);
    }
  } catch {
    await removeFiles(deps, written);
    return err({ code: 'reviews.unavailable' });
  }

  let result: Result<OwnReviewView, ReviewPhotoFailure>;
  try {
    result = await deps.unitOfWork.run<OwnReviewView, ReviewPhotoFailure>(
      context.market,
      async () => {
        // The account's lock first: two uploads of one account count the photos one after the
        // other, so a review never passes the Market's number.
        if (await overDailyLimit(deps, context, accountId, now, settings)) {
          return err({ code: 'reviews.rate-limited' } as const);
        }
        const review = await deps.reviews.findOwnProductReviewById(
          context.market,
          accountId,
          reviewId.value,
        );
        if (review === null) return notFound;
        const refused = editableNow(review, now, settings.editWindowDays);
        if (refused !== null) return err(refused);
        const current = await photosOf(deps, context, review.id);
        if (photosLeft(settings.photosMax, current.length) === 0) {
          return err({ code: 'reviews.photo-limit' } as const);
        }
        const photo = await deps.photos.insert(context.market, {
          id: photoId,
          reviewId: review.id,
          width: large.width,
          height: large.height,
          largeKey: keyOf('large'),
          thumbKey: keyOf('thumb'),
          largeBytes: large.bytes.length,
          createdAt: now,
        });

        // A photo is shown only after a human has seen it: a visible review goes back to the
        // queue (a held one is already there).
        const status: ReviewStatus = 'held';
        const changed: ProductReviewRecord = { ...review, status, editedAt: now };
        if (
          (await deps.reviews.saveProductReview(context.market, changed, review.status)) === 'stale'
        ) {
          return err({ code: 'reviews.not-editable' } as const);
        }
        await deps.reviews.appendModerationAction(
          context.market,
          logStatus(deps, changed, 'author-edit', PHOTO_ADDED_REASON, review.status, status, now),
        );
        await deps.reviews.appendSignals(
          context.market,
          signalsOf(deps, 'product-review', changed.id, [PHOTO_SIGNAL], now),
        );
        if (review.status !== 'held') {
          await recordHeld(deps, context, changed, now);
          await recordAuthorUpdate(deps, context, changed, 'held', now);
          await deps.reviews.rebuildSummaries(
            context.market,
            { products: [changed.productId], sellers: [] },
            now,
          );
        }
        return ok(ownReviewView(changed, settings.editWindowDays, null, [...current, photo]));
      },
    );
  } catch (error) {
    await removeFiles(deps, written);
    throw error;
  }
  if (!result.ok) await removeFiles(deps, written);
  return result;
}

// ---- the author removes a photo ---------------------------------------------------------------

export interface RemoveOwnReviewPhotoInput {
  readonly reviewId?: unknown;
  /** The photo's public id, as the author's own view shows it. */
  readonly photoId?: unknown;
}

/**
 * The author takes one photo off their review, at any time and in any status but deleted (the
 * same as deleting the review: a person may always take their own picture down). The review's
 * status does not change: what is left was seen, or will be, by a moderator.
 */
export async function removeOwnReviewPhoto(
  deps: ReviewPhotoDependencies,
  context: CallContext,
  input: RemoveOwnReviewPhotoInput,
): Promise<Result<OwnReviewView, ReviewPhotoFailure>> {
  const accountId = buyerAccountId(context);
  if (accountId === null) return denied;
  // Read, not write: a buyer may take a photo down while the Market is read-only.
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const reviewId = parseReviewId(input?.reviewId);
  const photoId = publicIdOf(input?.photoId);
  if (reviewId === null || !reviewId.ok || photoId === null) return notFound;

  const now = deps.clock.now();
  return deps.unitOfWork.run<OwnReviewView, ReviewPhotoFailure>(context.market, async () => {
    const review = await deps.reviews.findOwnProductReviewById(
      context.market,
      accountId,
      reviewId.value,
    );
    if (review === null || review.status === 'deleted-by-author') return notFound;
    const found = await deps.photos.findActiveByPublicId(context.market, photoId);
    // Another review's photo, or one that is already leaving, is the same answer as none.
    if (found === null || found.photo.reviewId !== review.id) return notFound;
    await deps.photos.markDeleting(context.market, { photoId: found.photo.id }, now);
    await deps.reviews.appendModerationAction(
      context.market,
      logStatus(
        deps,
        review,
        'author-edit',
        PHOTO_REMOVED_REASON,
        review.status,
        review.status,
        now,
      ),
    );
    return ok(
      ownReviewView(
        review,
        settings.editWindowDays,
        null,
        await photosOf(deps, context, review.id),
      ),
    );
  });
}

// ---- the reads --------------------------------------------------------------------------------

export interface ReadReviewPhotoInput {
  readonly photoId?: unknown;
  readonly size?: unknown;
}

type Audience = 'public' | 'author' | 'moderator';

/**
 * One rendition of a photo for one audience. `public`: only while photos are on and the review is
 * published. `author`: the caller's own review, in any status (they see what they added).
 * `moderator`: any active photo of the Market (moderation works whether reviews are on or off).
 * Every other case, whatever the reason, is the same `reviews.not-found`.
 */
export async function readReviewPhoto(
  deps: ReviewPhotoDependencies,
  context: CallContext,
  input: ReadReviewPhotoInput,
  audience: Audience,
): Promise<Result<ReviewPhotoBytes, ReviewPhotoFailure>> {
  let accountId: Id<'Account'> | null = null;
  if (audience === 'author') {
    accountId = buyerAccountId(context);
    if (accountId === null) return denied;
  } else if (audience === 'moderator' && adminAccountId(context) === null) {
    return denied;
  }
  if (audience !== 'moderator') {
    const switched = await activeSettings(deps, context);
    if (!switched.ok) return switched;
    if (audience === 'public' && !switched.value.photos) return notFound;
  }
  const photoId = publicIdOf(input?.photoId);
  const size = input?.size;
  if (photoId === null || !isReviewPhotoSize(size)) return notFound;

  const found = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.photos.findActiveByPublicId(context.market, photoId)),
    { readOnly: true },
  );
  if (!found.ok) return err({ code: 'reviews.unavailable' });
  const lookup = found.value;
  if (lookup === null) return notFound;
  if (audience === 'public' && lookup.reviewStatus !== 'published') return notFound;
  if (
    audience === 'author' &&
    (lookup.reviewAccountId !== accountId || lookup.reviewStatus === 'deleted-by-author')
  ) {
    return notFound;
  }
  let bytes: Buffer | null;
  try {
    bytes = await deps.photoFiles.read(
      size === 'large' ? lookup.photo.largeKey : lookup.photo.thumbKey,
    );
  } catch {
    return err({ code: 'reviews.unavailable' });
  }
  return bytes === null ? notFound : ok({ bytes, contentType: 'image/jpeg' });
}

// ---- a moderator removes a photo --------------------------------------------------------------

export interface RemovePhotoAsModeratorInput {
  readonly reviewId?: unknown;
  readonly photoId?: unknown;
  readonly reasonCode?: unknown;
}

/**
 * A moderator takes one photo off a review and keeps the rest of the review as it is (a good text
 * with an unsuitable picture). Behind the admin's two-step proof, spent in the unit, and audited
 * with codes only. The author is not told yet (a notice kind of its own is a later item).
 */
export async function removePhotoAsModerator(
  deps: ReviewPhotoDependencies,
  context: CallContext,
  input: RemovePhotoAsModeratorInput,
): Promise<Result<ModerationDetailView, ReviewPhotoFailure>> {
  if (adminAccountId(context) === null) return denied;
  const problems: FieldIssue[] = [];
  const reviewId = parseReviewId(input?.reviewId);
  if (reviewId === null || !reviewId.ok) problems.push({ path: 'reviewId', code: 'format' });
  const photoId = publicIdOf(input?.photoId);
  if (photoId === null) problems.push({ path: 'photoId', code: 'format' });
  const reasonCode = input?.reasonCode;
  if (!isPhotoRemoveReason(reasonCode)) problems.push({ path: 'reasonCode', code: 'value' });
  if (
    problems.length > 0 ||
    reviewId === null ||
    !reviewId.ok ||
    photoId === null ||
    !isPhotoRemoveReason(reasonCode)
  ) {
    return invalid(problems);
  }
  const now = deps.clock.now();

  return deps.unitOfWork.run<ModerationDetailView, ReviewPhotoFailure>(context.market, async () => {
    const detail = await deps.reviews.findForModeration(context.market, reviewId.value);
    if (detail === null) return notFound;
    const found = await deps.photos.findActiveByPublicId(context.market, photoId);
    if (found === null || found.photo.reviewId !== detail.review.id) return notFound;

    // After the checks, so a refused request does not use a code up; before the change, so a
    // missing proof commits nothing.
    const spent = await deps.stepUp.consume(context, REVIEWS_MODERATE_STEP_UP);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    const proof: ConsumedStepUp = spent.value;

    await deps.photos.markDeleting(context.market, { photoId: found.photo.id }, now);
    await deps.audit.record(
      context,
      ReviewPhotoRemoved.entry(detail.review.id, {
        before: { status: detail.review.status },
        after: {
          photoId: found.photo.id,
          reasonCode,
          stepUpSessionId: proof.sessionId,
          stepUpVerifiedAt: proof.verifiedAt,
        },
      }),
    );
    return ok(
      detailView(
        detail,
        await photosOf(deps, context, detail.review.id),
        categoryNamer(deps, context.market),
      ),
    );
  });
}

// ---- the file sweep ---------------------------------------------------------------------------

/**
 * The worker deletes the files of leaving photos, then their rows (rule `system`). A file the store
 * cannot delete now keeps its row, so the next run tries again: a leaving photo is never served,
 * and its files are never left without a row that names them. Runs whether reviews are on or off:
 * a person's wish to take a picture down does not wait for a switch.
 */
export async function sweepReviewPhotoFiles(
  deps: ReviewPhotoDependencies,
  context: CallContext,
): Promise<Result<{ readonly deleted: number; readonly failed: number }, ReviewPhotoFailure>> {
  const leaving = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.photos.listLeaving(context.market, PHOTO_SWEEP_BATCH)),
    { readOnly: true },
  );
  if (!leaving.ok) return err({ code: 'reviews.unavailable' });
  const gone: Id<'ReviewPhoto'>[] = [];
  let failed = 0;
  for (const photo of leaving.value) {
    try {
      for (const key of photo.keys) await deps.photoFiles.remove(key);
      gone.push(photo.id);
    } catch {
      failed += 1;
    }
  }
  if (gone.length === 0) return ok({ deleted: 0, failed });
  const deleted = await deps.unitOfWork.run(context.market, async () =>
    ok(await deps.photos.deleteLeaving(context.market, gone)),
  );
  if (!deleted.ok) return err({ code: 'reviews.unavailable' });
  return ok({ deleted: deleted.value, failed });
}
