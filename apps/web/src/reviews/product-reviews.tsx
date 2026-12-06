'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, useMemo, useRef, useState } from 'react';
import { formatDate } from '../format/date.ts';
import { intlLocale } from '../i18n/locale.ts';
import Link from 'next/link';
import { useStore } from '../shell/store-context.tsx';
import {
  markHelpful,
  readReviewsPage,
  reportReview,
  unmarkHelpful,
  type ReviewSort,
} from './reviews-api.ts';
import {
  averageOf,
  shareOf,
  type ProductSummary,
  type PublicReview,
  type QuickTag,
  REPORT_REASONS,
  type ReportReason,
  type ReviewsPage,
} from './reviews-model.ts';
import { PhotoThumbs, PhotoViewer } from './review-photo-ui.tsx';
import { publicReviewPhotoUrl, type PhotoBase, type ReviewPhotoUrl } from './review-photos.ts';
import { Stars } from './stars.tsx';
import { TagList } from './tag-list.tsx';

/** What the list shows: a star row, a quick tag, only reviews with photos, and the order. */
interface View {
  readonly stars: number | null;
  readonly tag: QuickTag | null;
  readonly photos: boolean;
  readonly sort: ReviewSort;
}

/**
 * The product page's reviews: the stars summary with the five-row chart (each row filters the
 * list), the quick tag counts (each filters the list too, reviews v2 phase 3), the published
 * reviews newest first, and "Show more". Only published reviews reach
 * this component; the page draws it only while the Market's reviews switch is on.
 */
export function ProductReviews({
  productId,
  summary,
  initial,
  sellers,
  photoBase = null,
}: {
  readonly productId: string;
  readonly summary: ProductSummary;
  readonly initial: ReviewsPage;
  /** Seller names of the product's offers, by seller id, for the "Bought from" label. */
  readonly sellers: Readonly<Record<string, string>>;
  /** Where review photos load from (reviews v2 phase 6); null: no photo is shown. */
  readonly photoBase?: PhotoBase | null;
}) {
  const t = useTranslations('reviews');
  const locale = useLocale();
  const [view, setView] = useState<View>({ stars: null, tag: null, photos: false, sort: 'recent' });
  const photoUrl = useMemo(() => publicReviewPhotoUrl(photoBase), [photoBase]);
  const [stripAt, setStripAt] = useState<number | null>(null);
  const strip = photoUrl === null ? [] : summary.photos.strip;
  const [page, setPage] = useState<ReviewsPage>(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // The newest request wins: a slow answer for an earlier filter never replaces a later one.
  const latest = useRef(0);
  const percentText = new Intl.NumberFormat(intlLocale(locale), { style: 'percent' });
  const average =
    summary.averageTimes100 === null ? null : averageOf(summary.averageTimes100, locale);
  const filter = view.stars;
  const sort = view.sort;

  async function load(target: View, cursor?: string, back?: View): Promise<void> {
    const ticket = ++latest.current;
    setBusy(true);
    setFailed(false);
    const next = await readReviewsPage(productId, {
      ...(target.stars === null ? {} : { stars: target.stars }),
      ...(target.tag === null ? {} : { tag: target.tag }),
      ...(target.photos ? { withPhotos: true } : {}),
      ...(cursor === undefined ? {} : { cursor }),
      sort: target.sort,
    });
    if (ticket !== latest.current) return;
    setBusy(false);
    if (next === null) {
      // The list still shows the earlier filter and order, so the controls go back to them.
      if (back !== undefined) setView(back);
      setFailed(true);
      return;
    }
    setPage((current) =>
      cursor === undefined
        ? next
        : { reviews: [...current.reviews, ...next.reviews], nextCursor: next.nextCursor },
    );
  }

  function show(target: View): void {
    const back = view;
    setView(target);
    if (
      target.stars === null &&
      target.tag === null &&
      !target.photos &&
      target.sort === 'recent'
    ) {
      // "All, newest first" is the page the server drew, no request.
      latest.current++;
      setBusy(false);
      setFailed(false);
      setPage(initial);
      return;
    }
    void load(target, undefined, back);
  }

  function choose(stars: number | null): void {
    if (stars === view.stars) return;
    show({ ...view, stars });
  }

  function chooseTag(tag: QuickTag | null): void {
    if (tag === view.tag) return;
    show({ ...view, tag });
  }

  return (
    <section className="sec rv" id="reviews" aria-labelledby="reviews-title">
      <h2 id="reviews-title">{t('title')}</h2>
      <div className="rv-sum">
        <div className="rv-avg">
          <b className="num">{average}</b>
          <Stars
            value={(summary.averageTimes100 ?? 0) / 100}
            label={t('average-label', { average: average ?? '0' })}
          />
          <small>{t('count', { count: summary.count })}</small>
        </div>
        <div className="rv-bars" role="group" aria-label={t('filter')}>
          {[5, 4, 3, 2, 1].map((stars) => {
            const count = summary.histogram[stars - 1] ?? 0;
            const percent = shareOf(count, summary.count);
            return (
              <button
                key={stars}
                type="button"
                className="rv-bar"
                aria-pressed={filter === stars}
                disabled={count === 0}
                aria-label={t('bar-label', { stars, count })}
                onClick={() => choose(filter === stars ? null : stars)}
              >
                <span className="num">{t('bar-stars', { stars })}</span>
                <span className="rv-track" aria-hidden="true">
                  <span style={{ inlineSize: `${percent}%` }} />
                </span>
                <span className="num">{percentText.format(percent / 100)}</span>
              </button>
            );
          })}
          {filter === null ? null : (
            <button type="button" className="rv-clear" onClick={() => choose(null)}>
              {t('show-all')}
            </button>
          )}
        </div>
      </div>
      {summary.tagCounts.length === 0 ? null : (
        <div className="rv-tagbar" role="group" aria-label={t('tags-filter')}>
          <span className="rv-tagbar-title">{t('tags-title')}</span>
          {summary.tagCounts.map(({ tag, count }) => (
            <button
              key={tag}
              type="button"
              className="rv-tagbtn"
              aria-pressed={view.tag === tag}
              aria-label={t('tag-filter-label', { tag: t(`tag.${tag}`), count })}
              onClick={() => chooseTag(view.tag === tag ? null : tag)}
            >
              <span>{t(`tag.${tag}`)}</span>
              <span className="num">{count}</span>
            </button>
          ))}
        </div>
      )}
      {strip.length === 0 || photoUrl === null ? null : (
        <div className="rv-strip">
          <h3 className="rv-strip-title">{t('photos.strip-title')}</h3>
          <PhotoThumbs
            photos={strip}
            url={photoUrl}
            onOpen={setStripAt}
            className="rv-photos rv-strip-list"
          />
          <PhotoViewer
            photos={strip}
            url={photoUrl}
            start={stripAt}
            onClose={() => setStripAt(null)}
          />
        </div>
      )}
      <div className="rv-tools">
        {photoUrl === null || summary.photos.reviewsWithPhotos === 0 ? null : (
          <button
            type="button"
            className="rv-tagbtn"
            aria-pressed={view.photos}
            aria-label={t('photos.filter-label', { count: summary.photos.reviewsWithPhotos })}
            onClick={() => show({ ...view, photos: !view.photos })}
          >
            <span>{t('photos.filter')}</span>
            <span className="num">{summary.photos.reviewsWithPhotos}</span>
          </button>
        )}
        <label className="rv-sort">
          <span>{t('sort')}</span>
          <select
            value={sort}
            onChange={(event) =>
              show({ ...view, sort: event.target.value === 'helpful' ? 'helpful' : 'recent' })
            }
          >
            <option value="recent">{t('sort-recent')}</option>
            <option value="helpful">{t('sort-helpful')}</option>
          </select>
        </label>
      </div>
      <div role="status" className="sr-only">
        {busy ? t('loading') : t('shown', { count: page.reviews.length })}
      </div>
      {page.reviews.length === 0 ? (
        <p className="rv-none">{busy ? t('loading') : t('none-here')}</p>
      ) : (
        <ul className="rv-list" aria-busy={busy}>
          {page.reviews.map((review) => (
            <li key={review.id}>
              <ReviewCard
                review={review}
                sellers={sellers}
                locale={locale}
                reportReasons={summary.reportReasons}
                photoUrl={photoUrl}
              />
            </li>
          ))}
        </ul>
      )}
      {failed ? (
        <p className="rv-err" role="alert">
          {t('failed')}
        </p>
      ) : null}
      {page.nextCursor === null ? null : (
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={() => void load(view, page.nextCursor ?? undefined)}
        >
          {t('more')}
        </button>
      )}
    </section>
  );
}

function ReviewCard({
  review,
  sellers,
  locale,
  reportReasons,
  photoUrl,
}: {
  readonly review: PublicReview;
  readonly sellers: Readonly<Record<string, string>>;
  readonly locale: string;
  readonly reportReasons: readonly ReportReason[];
  readonly photoUrl: ReviewPhotoUrl | null;
}) {
  const t = useTranslations('reviews');
  const [viewing, setViewing] = useState<number | null>(null);
  const day = (iso: string) =>
    formatDate(iso, locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const seller = sellers[review.sellerId];
  const who =
    review.author.kind === 'named'
      ? review.author.name
      : review.author.kind === 'former-customer'
        ? t('former-customer')
        : t('verified-buyer');
  return (
    <article className="rv-card">
      <div className="rv-head">
        <Stars value={review.rating} label={t('rating-label', { stars: review.rating })} />
        {review.title ? <b dir="auto">{review.title}</b> : null}
      </div>
      {review.body ? (
        <p className="rv-body" dir="auto">
          {review.body}
        </p>
      ) : null}
      {review.tags.length === 0 ? null : <TagList tags={review.tags} />}
      {photoUrl === null || review.photos.length === 0 ? null : (
        <>
          <PhotoThumbs photos={review.photos} url={photoUrl} onOpen={setViewing} />
          <PhotoViewer
            photos={review.photos}
            url={photoUrl}
            start={viewing}
            onClose={() => setViewing(null)}
          />
        </>
      )}
      <p className="rv-by">
        <bdi>{who}</bdi>
        <span className="rv-chip">{t('verified-purchase')}</span>
        {seller === undefined ? null : <span>{t('bought-from', { seller })}</span>}
        <time dateTime={review.publishedOn}>{day(review.publishedOn)}</time>
        {review.editedOn === null ? null : (
          <span>{t('edited', { date: day(review.editedOn) })}</span>
        )}
      </p>
      {review.reply === null ? null : (
        <div className="rv-reply">
          <p className="rv-reply-by">
            <b>
              {sellers[review.reply.sellerId] === undefined
                ? t('reply-from-seller')
                : t('reply-from', { seller: sellers[review.reply.sellerId] ?? '' })}
            </b>
            <time dateTime={review.reply.repliedOn}>{day(review.reply.repliedOn)}</time>
            {review.reply.editedOn === null ? null : (
              <span>{t('edited', { date: day(review.reply.editedOn) })}</span>
            )}
          </p>
          <p className="rv-body" dir="auto">
            {review.reply.body}
          </p>
        </div>
      )}
      <div className="rv-actions">
        <HelpfulButton review={review} />
        <ReportControl review={review} reasons={reportReasons} />
      </div>
    </article>
  );
}

/**
 * "Helpful (n)": a signed-in buyer marks the review, and presses again to take the vote back.
 * Whether this buyer voted before is not read (the list is public), so the button starts
 * unpressed; a press is idempotent on the server, so pressing for a vote that exists keeps it.
 */
function HelpfulButton({ review }: { readonly review: PublicReview }) {
  const t = useTranslations('reviews');
  const { customer } = useStore();
  const [count, setCount] = useState(review.helpfulCount);
  const [voted, setVoted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'own' | 'failed' | 'signed-out' | null>(null);

  async function press(): Promise<void> {
    setBusy(true);
    setProblem(null);
    const answer = await (voted ? unmarkHelpful(review.id) : markHelpful(review.id));
    setBusy(false);
    if (answer.kind === 'ok') {
      setCount(answer.value.helpfulCount);
      setVoted(answer.value.voted);
      return;
    }
    if (answer.kind === 'signed-out') setProblem('signed-out');
    else if (answer.kind === 'invalid' && answer.code === 'reviews.own-review') setProblem('own');
    else setProblem('failed');
  }

  return (
    <div className="rv-action">
      {customer === null ? (
        <>
          <span className="rv-helpful-count num">{t('helpful-count', { count })}</span>
          <Link href="/account">{t('helpful-sign-in')}</Link>
        </>
      ) : (
        <button
          type="button"
          className="rv-helpful"
          aria-pressed={voted}
          disabled={busy}
          onClick={() => void press()}
        >
          {t('helpful', { count })}
        </button>
      )}
      {problem === null ? null : (
        <span className="rv-err" role="alert">
          {t(`helpful-${problem}`)}
        </span>
      )}
    </div>
  );
}

/**
 * "Report": a signed-in buyer tells the moderators a review breaks the rules, with one reason from
 * the Market's list. A report never hides the review, and the answer is the same whether or not it
 * reached the moderators. Guests see no Report link (nothing to do until they sign in).
 */
function ReportControl({
  review,
  reasons,
}: {
  readonly review: PublicReview;
  readonly reasons: readonly ReportReason[];
}) {
  const t = useTranslations('reviews');
  const { customer } = useStore();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<'own' | 'failed' | 'signed-out' | 'limit' | 'pick' | null>(
    null,
  );
  // Only reasons this site has words for (the summary reader keeps only those too).
  const offered = REPORT_REASONS.filter((code) => reasons.includes(code));
  if (customer === null || offered.length === 0) return null;
  if (done) {
    return (
      <p className="rv-action rv-reported" role="status">
        {t('report-done')}
      </p>
    );
  }

  async function send(): Promise<void> {
    if (reason === null) {
      setProblem('pick');
      return;
    }
    setBusy(true);
    setProblem(null);
    const answer = await reportReview(review.id, reason);
    setBusy(false);
    if (answer.kind === 'ok') {
      setDone(true);
      return;
    }
    if (answer.kind === 'signed-out') setProblem('signed-out');
    else if (answer.kind === 'throttled') setProblem('limit');
    else if (
      answer.kind === 'invalid' &&
      (answer.code === 'reviews.own-review' || answer.code === 'reviews.own-store')
    ) {
      setProblem('own');
    } else setProblem('failed');
  }

  if (!open) {
    return (
      <div className="rv-action">
        <button
          type="button"
          className="rv-report"
          aria-expanded={false}
          aria-controls={`${id}-form`}
          onClick={() => setOpen(true)}
        >
          {t('report')}
        </button>
      </div>
    );
  }
  return (
    <form
      id={`${id}-form`}
      className="rv-report-form"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <fieldset disabled={busy}>
        <legend>{t('report-why')}</legend>
        {offered.map((code) => (
          <label key={code}>
            <input
              type="radio"
              name={`${id}-reason`}
              value={code}
              checked={reason === code}
              onChange={() => {
                setReason(code);
                setProblem(null);
              }}
            />
            <span>{t(`report-reason.${code}`)}</span>
          </label>
        ))}
        <p className="rv-report-note">{t('report-note')}</p>
        <div className="rv-report-buttons">
          <button type="submit" className="btn">
            {t('report-send')}
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setOpen(false);
              setProblem(null);
            }}
          >
            {t('report-cancel')}
          </button>
        </div>
      </fieldset>
      {problem === null ? null : (
        <p className="rv-err" role="alert">
          {t(`report-${problem}`)}
        </p>
      )}
    </form>
  );
}
