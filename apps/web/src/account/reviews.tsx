'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { ReviewForm, DeleteReview } from '../reviews/review-form.tsx';
import { OrderReviewForm, type OrderReviewOutcome } from '../reviews/order-review-form.tsx';
import {
  pendingOrdersOf,
  reviewTargetOf,
  type OwnReview,
  type PendingOrder,
  type QuickTagChoice,
} from '../reviews/reviews-model.ts';
import { PhotoThumbs, PhotoViewer } from '../reviews/review-photo-ui.tsx';
import { ownReviewPhotoUrl } from '../reviews/review-photos.ts';
import { Stars } from '../reviews/stars.tsx';
import { TagList } from '../reviews/tag-list.tsx';
import { useReviews } from '../reviews/use-reviews.ts';
import { AccountEmpty, AccountFrame, useDay } from './account-area.tsx';
import { productHref } from '../storefront/links.ts';
import { useAccount } from './account-state.tsx';

/** "N orders wait for your review" with a link, on Orders; nothing while reviews are off. */
export function ReviewsPrompt({ pending }: { readonly pending: readonly PendingOrder[] | null }) {
  const t = useTranslations('reviews.prompt');
  if (pending === null || pending.length === 0) return null;
  return (
    <p className="ac-note">
      <span>{t('waiting', { count: pending.length })}</span>{' '}
      <Link href="/account/reviews">{t('open')}</Link>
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
        if (part.sellerOrderId !== undefined)
          sellerOrders.set(part.sellerOrderId.toLowerCase(), part.reference);
        for (const line of part.lines) {
          // A sell unit's key is "<offer id>:<variant id>".
          const offer = line.offerId.split(':')[0];
          if (offer !== undefined) products.set(offer.toLowerCase(), line.name);
        }
      }
    return { products, sellers, sellerOrders };
  }, [orders]);
}

type Tab = 'to-review' | 'mine';

/**
 * Reviews: two tabs, "To review (N)" with one card per delivered seller order that still waits
 * (one form per order, reviews v2 phase 5b) and "Your reviews" with what the buyer has written.
 * A link may open one order's form with one product's stars filled in (`?order=&product=&stars=`);
 * nothing is sent until the buyer presses Submit.
 */
export function AccountReviews() {
  const t = useTranslations('reviews');
  const { source } = useAccount();
  const { state, reload } = useReviews(source.live);
  const names = useNames();
  const day = useDay();
  const query = useSearchParams();
  const target = useMemo(() => reviewTargetOf(query), [query]);
  const [tab, setTab] = useState<Tab | null>(null);
  const [open, setOpen] = useState<string | null>(target?.sellerOrderId ?? null);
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
  const pending = pendingOrdersOf(toReview);
  const sellerOf = (id: string) => names.sellers.get(id.toLowerCase()) ?? t('account.a-seller');
  const productOf = (offerId: string) =>
    names.products.get(offerId.toLowerCase()) ?? t('account.a-product');
  const visible = mine.reviews.filter((review) => review.status !== 'deleted-by-author');
  // A link to an order that has nothing left (reviewed, closed, not this account's) says so.
  const targetGone =
    target !== null && !pending.some((order) => order.sellerOrderId === target.sellerOrderId);
  const shown: Tab = tab ?? (pending.length > 0 || target !== null ? 'to-review' : 'mine');
  // The form closes and the lists reload; the notice stays, so the buyer (and a screen reader)
  // gets the confirmation after the form is gone.
  const done = (key: string) => {
    setOpen(null);
    setNotice(key);
    reload();
  };
  const orderDone = (outcome: OrderReviewOutcome) =>
    done(
      outcome.photoProblems > 0
        ? 'order-photos-failed'
        : outcome.held > 0
          ? 'order-held'
          : outcome.published + outcome.recorded > 0
            ? 'order'
            : 'rating',
    );
  return (
    <AccountFrame title={t('account.title')}>
      <div role="status">
        {notice === null ? null : <p className="ac-note">{t(`notice.${notice}`)}</p>}
      </div>
      <div className="ac-seg" role="group" aria-label={t('account.tabs')}>
        <button
          type="button"
          aria-pressed={shown === 'to-review'}
          onClick={() => setTab('to-review')}
        >
          {t('account.to-review-tab')}
          <span className="ac-seg-n num">{pending.length}</span>
        </button>
        <button type="button" aria-pressed={shown === 'mine'} onClick={() => setTab('mine')}>
          {t('account.mine-tab')}
          <span className="ac-seg-n num">{visible.length}</span>
        </button>
      </div>
      {shown === 'to-review' ? (
        <>
          {targetGone && notice === null ? (
            <p className="ac-note">{t('account.target-gone')}</p>
          ) : null}
          {pending.length === 0 ? (
            <AccountEmpty icon="bag" title={t('account.nothing')}>
              <p>{t('account.nothing-body')}</p>
            </AccountEmpty>
          ) : (
            <section className="ac-card" aria-labelledby="rv-to-review">
              <h2 id="rv-to-review">{t('account.to-review')}</h2>
              <ul className="rv-todo">
                {pending.map((order) => {
                  const seller = sellerOf(order.sellerId);
                  const reference = names.sellerOrders.get(order.sellerOrderId);
                  const expanded = open === order.sellerOrderId;
                  const fromLink =
                    target !== null && target.sellerOrderId === order.sellerOrderId ? target : null;
                  return (
                    <li key={order.sellerOrderId}>
                      <div className="rv-todo-row">
                        <span>
                          <b>{t('account.order-from', { seller })}</b>
                          <small>
                            {reference === undefined ? null : (
                              <>
                                <bdi>{reference}</bdi> ·{' '}
                              </>
                            )}
                            {t('account.delivered', { date: day(order.deliveredAt.slice(0, 10)) })}{' '}
                            {/* The date stays whole on a phone: the line breaks before it. */}
                            <span className="rv-until">
                              · {t('account.until', { date: day(order.windowEndsAt.slice(0, 10)) })}
                            </span>
                          </small>
                          <small className="rv-todo-items">
                            {order.products.length === 0
                              ? t('account.only-seller')
                              : order.products.map((p) => productOf(p.offerId)).join(', ')}
                          </small>
                        </span>
                        <button
                          className="btn ghost"
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => setOpen(expanded ? null : order.sellerOrderId)}
                        >
                          {t('account.review-order')}
                        </button>
                      </div>
                      {expanded ? (
                        <OrderReviewForm
                          order={order}
                          sellerName={seller}
                          productName={(product) => productOf(product.offerId)}
                          quickTags={toReview.quickTags}
                          photosMax={toReview.photosMax}
                          startWith={
                            fromLink?.productId != null && fromLink.stars !== null
                              ? { productId: fromLink.productId, stars: fromLink.stars }
                              : null
                          }
                          onDone={orderDone}
                          onCancel={() => {
                            setOpen(null);
                            reload();
                          }}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      ) : visible.length === 0 ? (
        <AccountEmpty icon="bag" title={t('account.none-written')}>
          <p>{t('account.nothing-body')}</p>
        </AccountEmpty>
      ) : (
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
          <Link href={productHref(review.productId, knownName)} prefetch={false}>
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
