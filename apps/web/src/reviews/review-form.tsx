'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { ApiResult, FieldProblem } from '../account/customer-api.ts';
import {
  addReviewPhoto,
  deleteReview,
  editReview,
  removeReviewPhoto,
  submitReview,
  type SubmittedReview,
} from './reviews-api.ts';
import {
  NO_QUICK_TAGS,
  type OwnReview,
  type QuickTag,
  type QuickTagChoice,
} from './reviews-model.ts';
import { PhotoPicker, type PickedPhoto } from './review-photo-ui.tsx';
import { ownReviewPhotoUrl } from './review-photos.ts';
import { StarInput } from './stars.tsx';

/** The message key (under `reviews.errors`) for a refusal of a review or rating call. */
export function errorKeyOf(result: ApiResult<unknown>): string | null {
  switch (result.kind) {
    case 'ok':
      return null;
    case 'signed-out':
      return 'signed-out';
    case 'throttled':
      return 'rate-limited';
    case 'failed':
      return 'failed';
    case 'invalid':
      switch (result.code) {
        case 'reviews.window-closed':
        case 'reviews.edit-window-closed':
        case 'reviews.not-editable':
        case 'reviews.already-reviewed':
        case 'reviews.already-rated':
        case 'reviews.not-eligible':
        case 'reviews.own-store':
        case 'reviews.disabled':
        case 'reviews.not-found':
          return result.code.slice('reviews.'.length);
        case 'validation.failed':
          return 'check-fields';
        default:
          return 'failed';
      }
  }
}

const fieldError = (fields: readonly FieldProblem[], path: string): boolean =>
  fields.some((field) => field.path === path);

type Phase =
  | { readonly kind: 'editing' }
  | { readonly kind: 'saving' }
  | {
      readonly kind: 'done';
      readonly review: SubmittedReview['review'];
      readonly outcome: string;
      /** Photos that could not be added or taken off (the review itself was saved). */
      readonly photoProblems: number;
    };

/**
 * Sends the form's photo changes after the review itself was saved: the marked ones taken off,
 * then the new ones added one by one. Answers the review as it is now and how many failed.
 */
export async function sendPhotos(
  review: OwnReview,
  removed: readonly string[],
  picked: readonly PickedPhoto[],
): Promise<{ review: OwnReview; problems: number }> {
  let current = review;
  let problems = 0;
  for (const photoId of removed) {
    const result = await removeReviewPhoto(current.id, photoId);
    if (result.kind === 'ok') current = result.value;
    else problems += 1;
  }
  for (const photo of picked) {
    const result = await addReviewPhoto(current.id, photo.data);
    if (result.kind === 'ok') current = result.value;
    else problems += 1;
  }
  return { review: current, problems };
}

/**
 * The review form of one product: stars (required), quick tags (optional, when the Market offers
 * them), a title and text (optional) and "show me as Verified buyer". New or an edit of the
 * buyer's own review. The text goes only to the API.
 */
export function ReviewForm({
  productId,
  productName,
  existing,
  quickTags = NO_QUICK_TAGS,
  photosMax = 0,
  onSaved,
  onCancel,
}: {
  readonly productId: string;
  readonly productName: string;
  readonly existing?: OwnReview | undefined;
  /** The tags the Market offers today and how many one review may carry. */
  readonly quickTags?: QuickTagChoice;
  /** How many photos one review may carry (reviews v2 phase 6); 0: no photo part. */
  readonly photosMax?: number;
  readonly onSaved: (review: OwnReview, outcome: string) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslations('reviews.form');
  const te = useTranslations('reviews.errors');
  const id = useId();
  const [rating, setRating] = useState(existing?.rating ?? 0);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [body, setBody] = useState(existing?.body ?? '');
  const [anonymous, setAnonymous] = useState(existing?.anonymous ?? false);
  // Only the offered tags of an existing review start ticked; one switched off stays stored.
  const [tags, setTags] = useState<readonly QuickTag[]>(
    (existing?.tags ?? []).filter((tag) => quickTags.offered.includes(tag)),
  );
  const [phase, setPhase] = useState<Phase>({ kind: 'editing' });
  const [problem, setProblem] = useState<string | null>(null);
  const [fields, setFields] = useState<readonly FieldProblem[]>([]);
  const [missingStars, setMissingStars] = useState(false);
  const [removedPhotos, setRemovedPhotos] = useState<readonly string[]>([]);
  const [pickedPhotos, setPickedPhotos] = useState<readonly PickedPhoto[]>([]);
  // The photo part shows while the Market takes photos, or to take off photos a review has.
  const ownPhotos = existing?.photos ?? [];
  const showPhotos = photosMax > 0 || ownPhotos.length > 0;

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (phase.kind === 'saving') return;
    if (rating < 1) {
      setMissingStars(true);
      return;
    }
    setPhase({ kind: 'saving' });
    setProblem(null);
    setFields([]);
    // No tags offered: none sent, so an edit keeps the stored ones.
    const input = {
      rating,
      title,
      body,
      anonymous,
      ...(quickTags.offered.length === 0 ? {} : { tags }),
    };
    const result =
      existing === undefined
        ? await submitReview(productId, input)
        : await editReview(existing.id, input);
    const key = errorKeyOf(result);
    if (key !== null || result.kind !== 'ok') {
      setPhase({ kind: 'editing' });
      setProblem(key ?? 'failed');
      setFields(result.kind === 'invalid' ? result.fields : []);
      return;
    }
    const saved: { outcome: string; review: OwnReview } =
      existing === undefined
        ? (result.value as SubmittedReview)
        : { outcome: 'edited', review: result.value as OwnReview };
    const photos = await sendPhotos(saved.review, removedPhotos, pickedPhotos);
    for (const photo of pickedPhotos) URL.revokeObjectURL(photo.preview);
    setPhase({
      kind: 'done',
      review: photos.review,
      outcome: saved.outcome,
      photoProblems: photos.problems,
    });
    onSaved(photos.review, saved.outcome);
  }

  if (phase.kind === 'done') {
    const note =
      phase.outcome === 'purchase-recorded'
        ? 'recorded'
        : phase.review.status === 'held'
          ? 'held'
          : 'published';
    return (
      <>
        <p className="ac-note" role="status">
          {t(`done-${note}`)}
        </p>
        {phase.photoProblems === 0 ? null : (
          <p className="rv-err" role="alert">
            {t('photos-failed', { count: phase.photoProblems })}
          </p>
        )}
      </>
    );
  }
  return (
    <form className="rv-form" onSubmit={(event) => void save(event)} noValidate>
      <h3>
        {existing === undefined
          ? t('write-title', { name: productName })
          : t('edit-title', { name: productName })}
      </h3>
      <StarInput
        legend={t('stars')}
        value={rating}
        onChange={(value) => {
          setRating(value);
          setMissingStars(false);
        }}
        optionLabel={(stars) => t('stars-option', { stars })}
        error={missingStars ? t('stars-required') : undefined}
      />
      {quickTags.offered.length === 0 ? null : (
        <QuickTagPicker
          choice={quickTags}
          value={tags}
          onChange={setTags}
          invalid={fieldError(fields, 'tags')}
        />
      )}
      <div className={fieldError(fields, 'title') ? 'ac-fld bad' : 'ac-fld'}>
        <label htmlFor={`${id}-title`}>{t('title')}</label>
        <input
          id={`${id}-title`}
          aria-invalid={fieldError(fields, 'title') || undefined}
          aria-describedby={fieldError(fields, 'title') ? `${id}-title-err` : undefined}
          value={title}
          autoComplete="off"
          onChange={(event) => setTitle(event.target.value)}
        />
        {fieldError(fields, 'title') ? (
          <small id={`${id}-title-err`} className="err">
            {t('title-bad')}
          </small>
        ) : null}
      </div>
      <div className={fieldError(fields, 'body') ? 'ac-fld bad' : 'ac-fld'}>
        <label htmlFor={`${id}-body`}>{t('body')}</label>
        <textarea
          id={`${id}-body`}
          className="rv-text"
          rows={5}
          value={body}
          aria-invalid={fieldError(fields, 'body') || undefined}
          aria-describedby={
            fieldError(fields, 'body') ? `${id}-body-hint ${id}-body-err` : `${id}-body-hint`
          }
          onChange={(event) => setBody(event.target.value)}
        />
        <small id={`${id}-body-hint`}>{t('body-hint')}</small>
        {fieldError(fields, 'body') ? (
          <small id={`${id}-body-err`} className="err">
            {t('body-bad')}
          </small>
        ) : null}
      </div>
      {showPhotos ? (
        <PhotoPicker
          max={Math.max(photosMax, ownPhotos.length - removedPhotos.length)}
          existing={ownPhotos}
          url={ownReviewPhotoUrl}
          removed={removedPhotos}
          picked={pickedPhotos}
          onRemoved={setRemovedPhotos}
          onPicked={setPickedPhotos}
        />
      ) : null}
      <label className="rv-check">
        <input
          type="checkbox"
          checked={anonymous}
          onChange={(event) => setAnonymous(event.target.checked)}
        />
        <span>
          {t('anonymous')}
          <small>{t('anonymous-hint')}</small>
        </span>
      </label>
      {problem === null ? null : (
        <p className="rv-err" role="alert">
          {te(problem)}
        </p>
      )}
      <div className="ac-acts">
        <button className="btn" type="submit" aria-disabled={phase.kind === 'saving' || undefined}>
          {phase.kind === 'saving' ? t('saving') : existing === undefined ? t('submit') : t('save')}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          {t('cancel')}
        </button>
      </div>
    </form>
  );
}

/** "Delete my review", with a confirmation (it is removed from the product page at once). */
export function DeleteReview({
  review,
  onDeleted,
}: {
  readonly review: OwnReview;
  readonly onDeleted: () => void;
}) {
  const t = useTranslations('reviews.delete');
  const te = useTranslations('reviews.errors');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  // The button that was pressed is gone: focus moves into the question.
  useEffect(() => {
    if (asking) confirm.current?.focus();
  }, [asking]);
  if (!asking) {
    return (
      <button className="btn ghost ac-danger" type="button" onClick={() => setAsking(true)}>
        {t('button')}
      </button>
    );
  }
  return (
    <div className="ac-confirm" role="alertdialog" aria-labelledby={`del-${review.id}`}>
      <b id={`del-${review.id}`}>{t('title')}</b>
      <span>{t('body')}</span>
      {problem === null ? null : (
        <span className="rv-err" role="alert">
          {te(problem)}
        </span>
      )}
      <div className="ac-acts">
        <button
          ref={confirm}
          className="btn ghost ac-danger"
          type="button"
          aria-disabled={busy || undefined}
          onClick={() => {
            if (busy) return;
            setBusy(true);
            void deleteReview(review.id).then((result) => {
              setBusy(false);
              const key = errorKeyOf(result);
              if (key === null) onDeleted();
              else setProblem(key);
            });
          }}
        >
          {t('confirm')}
        </button>
        <button className="btn ghost" type="button" onClick={() => setAsking(false)}>
          {t('keep')}
        </button>
      </div>
    </div>
  );
}

/**
 * The quick tags as toggle chips (reviews v2 phase 3): each a checkbox, so a keyboard and a screen
 * reader treat them as a group of choices; once the Market's number is reached the others are
 * disabled until one is taken off.
 */
export function QuickTagPicker({
  choice,
  value,
  onChange,
  invalid,
}: {
  readonly choice: QuickTagChoice;
  readonly value: readonly QuickTag[];
  readonly onChange: (tags: readonly QuickTag[]) => void;
  readonly invalid: boolean;
}) {
  const t = useTranslations('reviews.form');
  const tt = useTranslations('reviews.tag');
  const id = useId();
  const full = value.length >= choice.max;
  return (
    <fieldset className="rv-tags-pick" aria-describedby={`${id}-hint`}>
      <legend>{t('tags')}</legend>
      <small id={`${id}-hint`}>{t('tags-hint', { max: choice.max })}</small>
      <div className="rv-pick">
        {choice.offered.map((tag) => {
          const on = value.includes(tag);
          return (
            <label key={tag} className={on ? 'rv-pick-tag on' : 'rv-pick-tag'}>
              <input
                type="checkbox"
                checked={on}
                disabled={!on && full}
                onChange={() =>
                  onChange(
                    on
                      ? value.filter((item) => item !== tag)
                      : choice.offered.filter((item) => item === tag || value.includes(item)),
                  )
                }
              />
              <span>{tt(tag)}</span>
            </label>
          );
        })}
      </div>
      {invalid ? (
        <small className="err" role="alert">
          {t('tags-bad', { max: choice.max })}
        </small>
      ) : null}
    </fieldset>
  );
}
