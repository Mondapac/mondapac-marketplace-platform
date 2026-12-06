'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ReviewForm, DeleteReview } from '../reviews/review-form.tsx';
import type {
  OwnReview,
  QuickTagChoice,
  ToReviewProduct,
  ToReviewSellerOrder,
} from '../reviews/reviews-model.ts';
import { PhotoThumbs, PhotoViewer } from '../reviews/review-photo-ui.tsx';
import { ownReviewPhotoUrl } from '../reviews/review-photos.ts';
import { SellerRatingForm } from '../reviews/seller-rating-form.tsx';
import { Stars } from '../reviews/stars.tsx';
import { TagList } from '../reviews/tag-list.tsx';
import { useReviews, useWaitingCount } from '../reviews/use-reviews.ts';
import { AccountEmpty, AccountFrame, useDay } from './account-area.tsx';
import { productHref } from '../storefront/links.ts';
import { useAccount } from './account-state.tsx';

/** "N things wait for your review" with a link, on Orders; nothing while reviews are off. */
export function ReviewsPrompt() {
  const t = useTranslations('reviews.prompt');
  const { source } = useAccount();
  const count = useWaitingCount(source.live);
  if (count === null || count === 0) return null;
  return (
    <p className="ac-note">
      <span>{t('waiting', { count })}</span> <Link href="/account/reviews">{t('open')}</Link>
    </p>
  );
}

/** The names the account already holds, by id: products by offer, sellers by seller id. */
function useNames() {
  const { orders } = useAccount();
  return useMemo(() => {
    const products = new Map<string, string>();
    const sellers = new Map<string, string>();
    const sellerOrders = new Map<string, string>();
    for (const order of orders)
      for (const part of order.parts) {
        sellers.set(part.sellerId.toLowerCase(), part.sellerName);
        for (const line of part.lines) {
          // A sell unit's key is "<offer id>:<variant id>".
          const offer = line.offerId.split(':')[0];
          if (offer !== undefined) products.set(offer.toLowerCase(), line.name);
        }
      }
    return { products, sellers, sellerOrders };
  }, [orders]);
}

/** Reviews: what waits for one, and what the buyer has written. */
export function AccountReviews() {
  const t = useTranslations('reviews');
  const { source } = useAccount();
  const { state, reload } = useReviews(source.live);
  const names = useNames();
  const day = useDay();
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (state.kind === 'loading') {
    return (
      <AccountFrame title={t('account.title')}>
        <p role="status">{t('loading')}</p>
      </AccountFrame>
    );
  }
  if (state.kind === 'off' || state.kind === 'failed') {
    return (
      <AccountFrame title={t('account.title')}>
        <AccountEmpty
          icon="bag"
          title={state.kind === 'off' ? t('account.off') : t('account.failed')}
        >
          <p>{state.kind === 'off' ? t('account.off-body') : t('account.failed-body')}</p>
          <Link className="btn" href="/account/orders">
            {t('account.to-orders')}
          </Link>
        </AccountEmpty>
      </AccountFrame>
    );
  }
  const { toReview, mine } = state;
  const sellerOf = (id: string) => names.sellers.get(id.toLowerCase()) ?? t('account.a-seller');
  const productOf = (offerId: string) =>
    names.products.get(offerId.toLowerCase()) ?? t('account.a-product');
  const visible = mine.reviews.filter((review) => review.status !== 'deleted-by-author');
  const nothing =
    toReview.products.length === 0 && toReview.sellerOrders.length === 0 && visible.length === 0;
  // The form closes and the lists reload; the notice stays, so the buyer (and a screen reader)
  // gets the confirmation after the form is gone.
  const done = (key: string) => {
    setOpen(null);
    setNotice(key);
    reload();
  };
  return (
    <AccountFrame title={t('account.title')}>
      <div role="status">
        {notice === null ? null : <p className="ac-note">{t(`notice.${notice}`)}</p>}
      </div>
      {nothing ? (
        <AccountEmpty icon="bag" title={t('account.nothing')}>
          <p>{t('account.nothing-body')}</p>
        </AccountEmpty>
      ) : null}
      {toReview.products.length === 0 && toReview.sellerOrders.length === 0 ? null : (
        <section className="ac-card" aria-labelledby="rv-to-review">
          <h2 id="rv-to-review">{t('account.to-review')}</h2>
          <ul className="rv-todo">
            {toReview.products.map((item: ToReviewProduct) => {
              const key = `p-${item.productId}`;
              return (
                <li key={key}>
                  <div className="rv-todo-row">
                    <span>
                      <b>{productOf(item.offerId)}</b>
                      <small>
                        {t('account.from', { seller: sellerOf(item.sellerId) })} ·{' '}
                        {t('account.until', { date: day(item.windowEndsAt.slice(0, 10)) })}
                      </small>
                    </span>
                    <button
                      className="btn ghost"
                      type="button"
                      aria-expanded={open === key}
                      onClick={() => setOpen(open === key ? null : key)}
                    >
                      {t('account.write')}
                    </button>
                  </div>
                  {open === key ? (
                    <ReviewForm
                      productId={item.productId}
                      productName={productOf(item.offerId)}
                      quickTags={toReview.quickTags}
                      photosMax={toReview.photosMax}
                      onSaved={(review, outcome) =>
                        done(
                          outcome === 'purchase-recorded'
                            ? 'recorded'
                            : review.status === 'held'
                              ? 'held'
                              : 'published',
                        )
                      }
                      onCancel={() => setOpen(null)}
                    />
                  ) : null}
                </li>
              );
            })}
            {toReview.sellerOrders.map((item: ToReviewSellerOrder) => {
              const key = `s-${item.sellerOrderId}`;
              return (
                <li key={key}>
                  <div className="rv-todo-row">
                    <span>
                      <b>{t('account.rate-seller', { seller: sellerOf(item.sellerId) })}</b>
                      <small>
                        {t('account.delivered', { date: day(item.deliveredAt.slice(0, 10)) })} ·{' '}
                        {t('account.until', { date: day(item.windowEndsAt.slice(0, 10)) })}
                      </small>
                    </span>
                    <button
                      className="btn ghost"
                      type="button"
                      aria-expanded={open === key}
                      onClick={() => setOpen(open === key ? null : key)}
                    >
                      {t('account.rate')}
                    </button>
                  </div>
                  {open === key ? (
                    <SellerRatingForm
                      sellerOrderId={item.sellerOrderId}
                      sellerName={sellerOf(item.sellerId)}
                      onSaved={() => done('rating')}
                      onCancel={() => setOpen(null)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {visible.length === 0 ? null : (
        <section className="ac-card" aria-labelledby="rv-mine">
          <h2 id="rv-mine">{t('account.mine')}</h2>
          <ul className="rv-todo">
            {visible.map((review) => (
              <li key={review.id}>
                <OwnReviewRow
                  review={review}
                  name={productOf(review.offerId)}
                  knownName={names.products.get(review.offerId.toLowerCase())}
                  quickTags={toReview.quickTags}
                  photosMax={toReview.photosMax}
                  editing={open === `r-${review.id}`}
                  onEdit={() => setOpen(open === `r-${review.id}` ? null : `r-${review.id}`)}
                  onChanged={(kind) => done(kind)}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </AccountFrame>
  );
}

function OwnReviewRow({
  review,
  name,
  knownName,
  quickTags,
  photosMax,
  editing,
  onEdit,
  onChanged,
}: {
  readonly review: OwnReview;
  readonly name: string;
  /** The product's real name, when the account holds it; not the "a product" stand-in. */
  readonly knownName?: string | undefined;
  readonly quickTags: QuickTagChoice;
  readonly photosMax: number;
  readonly editing: boolean;
  readonly onEdit: () => void;
  readonly onChanged: (kind: 'saved' | 'deleted') => void;
}) {
  const t = useTranslations('reviews');
  const day = useDay();
  const editable = Date.parse(review.editableUntil) > Date.now();
  const [viewing, setViewing] = useState<number | null>(null);
  return (
    <div className="rv-own">
      <div className="rv-todo-row">
        <span>
          <Link href={productHref(review.productId, knownName)}>
            <b>{name}</b>
          </Link>
          <Stars value={review.rating} label={t('rating-label', { stars: review.rating })} />
          <span className={`ac-badge ${review.status === 'published' ? 'ok' : 'wait'}`}>
            {t(`status.${review.status}`)}
          </span>
        </span>
      </div>
      {review.status === 'hidden' || review.status === 'removed' ? (
        <p className="rv-why" role="note">
          {t(`why.${review.hiddenReason ?? 'unknown'}`)}{' '}
          <Link href="/review-policy">{t('policy')}</Link>
        </p>
      ) : null}
      {review.title ? <b dir="auto">{review.title}</b> : null}
      {review.body ? (
        <p className="rv-body" dir="auto">
          {review.body}
        </p>
      ) : null}
      {review.tags.length === 0 ? null : <TagList tags={review.tags} />}
      {review.photos.length === 0 || editing ? null : (
        <>
          <PhotoThumbs photos={review.photos} url={ownReviewPhotoUrl} onOpen={setViewing} />
          <PhotoViewer
            photos={review.photos}
            url={ownReviewPhotoUrl}
            start={viewing}
            onClose={() => setViewing(null)}
          />
        </>
      )}
      {editing ? (
        <ReviewForm
          productId={review.productId}
          productName={name}
          existing={review}
          quickTags={quickTags}
          photosMax={photosMax}
          onSaved={() => onChanged('saved')}
          onCancel={onEdit}
        />
      ) : (
        <div className="ac-acts">
          {editable ? (
            <button className="btn ghost" type="button" onClick={onEdit}>
              {t('account.edit')}
            </button>
          ) : (
            <small>
              {t('account.edit-closed', { date: day(review.editableUntil.slice(0, 10)) })}
            </small>
          )}
          <DeleteReview review={review} onDeleted={() => onChanged('deleted')} />
        </div>
      )}
    </div>
  );
}
