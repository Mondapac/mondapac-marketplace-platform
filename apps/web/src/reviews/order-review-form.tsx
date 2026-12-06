'use client';

import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import type { FieldProblem } from '../account/customer-api.ts';
import { errorKeyOf, QuickTagPicker, sendPhotos } from './review-form.tsx';
import { PhotoPicker, type PickedPhoto } from './review-photo-ui.tsx';
import { ownReviewPhotoUrl } from './review-photos.ts';
import { submitReview } from './reviews-api.ts';
import type { PendingOrder, QuickTag, QuickTagChoice, ToReviewProduct } from './reviews-model.ts';
import {
  NO_SELLER_ANSWERS,
  SellerRatingFields,
  sellerAnswersComplete,
  sendSellerAnswers,
  type SellerAnswers,
} from './seller-rating-form.tsx';
import { StarInput } from './stars.tsx';

interface ItemDraft {
  readonly rating: number;
  readonly tags: readonly QuickTag[];
  readonly title: string;
  readonly body: string;
  /** The "Add a few words" box is open. */
  readonly writing: boolean;
  /**
   * The title field is shown: the form asks for no title, but a Market that requires one (or
   * refuses the one sent) answers `title`, and the buyer then needs the field to send the review.
   */
  readonly titled: boolean;
  /** Photos picked for this product (reviews v2 phase 6), sent after its review is saved. */
  readonly photos: readonly PickedPhoto[];
}
const EMPTY_ITEM: ItemDraft = {
  rating: 0,
  tags: [],
  title: '',
  body: '',
  writing: false,
  titled: false,
  photos: [],
};

/** How the order's form ended: what was saved, for the page's thank-you note. */
export interface OrderReviewOutcome {
  readonly published: number;
  readonly held: number;
  readonly recorded: number;
  readonly rated: boolean;
  /** Photos that could not be added (their reviews were saved). */
  readonly photoProblems: number;
}

type ItemState =
  | { readonly kind: 'saved' }
  | { readonly kind: 'refused'; readonly key: string; readonly fields: readonly FieldProblem[] };

/**
 * One form for one delivered seller order (reviews v2 phase 5b): stars and quick tags for each
 * product still waiting, a few optional words each, the seller rating (optional) and one Submit.
 * Only the products that got stars are sent; a product without stars is left for later. Nothing
 * is sent before the buyer presses Submit, also when a link filled in the stars.
 */
export function OrderReviewForm({
  order,
  productName,
  sellerName,
  quickTags,
  photosMax = 0,
  startWith,
  onDone,
  onCancel,
}: {
  readonly order: PendingOrder;
  readonly productName: (product: ToReviewProduct) => string;
  readonly sellerName: string;
  readonly quickTags: QuickTagChoice;
  /** How many photos one review may carry (reviews v2 phase 6); 0: no photo part. */
  readonly photosMax?: number;
  /** Stars a link filled in for one product of this order. */
  readonly startWith?: { readonly productId: string; readonly stars: number } | null;
  readonly onDone: (outcome: OrderReviewOutcome) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslations('reviews.order-form');
  const tf = useTranslations('reviews.form');
  const te = useTranslations('reviews.errors');
  const id = useId();
  const [items, setItems] = useState<Readonly<Record<string, ItemDraft>>>(() =>
    startWith != null && order.products.some((p) => p.productId === startWith.productId)
      ? { [startWith.productId]: { ...EMPTY_ITEM, rating: startWith.stars } }
      : {},
  );
  const [anonymous, setAnonymous] = useState(false);
  const [seller, setSeller] = useState<SellerAnswers>(NO_SELLER_ANSWERS);
  const [sellerMissing, setSellerMissing] = useState(false);
  const [sellerState, setSellerState] = useState<ItemState | null>(null);
  const [states, setStates] = useState<Readonly<Record<string, ItemState>>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [totals, setTotals] = useState<OrderReviewOutcome>({
    published: 0,
    held: 0,
    recorded: 0,
    rated: false,
    photoProblems: 0,
  });

  const itemOf = (productId: string): ItemDraft => items[productId] ?? EMPTY_ITEM;
  const change = (productId: string, patch: Partial<ItemDraft>) =>
    setItems((current) => ({
      ...current,
      [productId]: { ...(current[productId] ?? EMPTY_ITEM), ...patch },
    }));
  const open = order.products.filter((p) => states[p.productId]?.kind !== 'saved');
  const sellerOpen = order.rateSeller && sellerState?.kind !== 'saved';

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    const starred = open.filter((p) => itemOf(p.productId).rating >= 1);
    const sendSeller = sellerOpen && seller.satisfaction >= 1;
    if (sendSeller && !sellerAnswersComplete(seller)) {
      setSellerMissing(true);
      return;
    }
    if (starred.length === 0 && !sendSeller) {
      setProblem('nothing-starred');
      return;
    }
    setBusy(true);
    setProblem(null);
    let next = { ...totals };
    const nextStates: Record<string, ItemState> = { ...states };
    // One request at a time: the API counts a daily number of writes per buyer.
    for (const product of starred) {
      const draft = itemOf(product.productId);
      const result = await submitReview(product.productId, {
        rating: draft.rating,
        title: draft.title,
        body: draft.body,
        anonymous,
        ...(quickTags.offered.length === 0 ? {} : { tags: draft.tags }),
      });
      const key = errorKeyOf(result);
      if (key !== null || result.kind !== 'ok') {
        nextStates[product.productId] = {
          kind: 'refused',
          key: key ?? 'failed',
          fields: result.kind === 'invalid' ? result.fields : [],
        };
        // A text the Market requires (or refuses) shows the box again, and the title field when the
        // title is what was refused.
        if (result.kind === 'invalid' && result.fields.length > 0)
          change(product.productId, {
            writing: true,
            ...(result.fields.some((field) => field.path === 'title') ? { titled: true } : {}),
          });
        continue;
      }
      nextStates[product.productId] = { kind: 'saved' };
      const saved = result.value;
      // A recorded purchase changed no review, so its photos are not sent.
      const photos =
        saved.outcome === 'purchase-recorded' || draft.photos.length === 0
          ? { review: saved.review, problems: 0 }
          : await sendPhotos(saved.review, [], draft.photos);
      next = { ...next, photoProblems: next.photoProblems + photos.problems };
      next =
        saved.outcome === 'purchase-recorded'
          ? { ...next, recorded: next.recorded + 1 }
          : photos.review.status === 'held'
            ? { ...next, held: next.held + 1 }
            : { ...next, published: next.published + 1 };
    }
    let sellerResult: ItemState | null = sellerState;
    if (sendSeller) {
      const result = await sendSellerAnswers(order.sellerOrderId, seller);
      const key = errorKeyOf(result);
      sellerResult = key === null ? { kind: 'saved' } : { kind: 'refused', key, fields: [] };
      if (key === null) next = { ...next, rated: true };
    }
    setBusy(false);
    setStates(nextStates);
    setSellerState(sellerResult);
    setTotals(next);
    const refused =
      Object.values(nextStates).some((s) => s.kind === 'refused') ||
      sellerResult?.kind === 'refused';
    if (!refused) onDone(next);
  }

  const headingId = `${id}-title`;
  return (
    <form
      className="rv-form rv-order-form"
      onSubmit={(event) => void save(event)}
      noValidate
      aria-labelledby={headingId}
    >
      <h3 id={headingId}>{t('title', { seller: sellerName })}</h3>
      {open.length === 0 ? null : <p className="rv-order-hint">{t('hint')}</p>}
      <ul className="rv-order-items">
        {order.products.map((product) => {
          const name = productName(product);
          const state = states[product.productId];
          if (state?.kind === 'saved') {
            return (
              <li key={product.productId} className="rv-order-item done">
                <b>{name}</b> <span className="ac-badge ok">{t('item-saved')}</span>
              </li>
            );
          }
          const draft = itemOf(product.productId);
          const refused = state?.kind === 'refused' ? state : null;
          const bodyBad = refused?.fields.some((field) => field.path === 'body') ?? false;
          const titleBad = refused?.fields.some((field) => field.path === 'title') ?? false;
          const textId = `${id}-${product.productId}-text`;
          const titleId = `${id}-${product.productId}-title`;
          return (
            <li key={product.productId} className="rv-order-item">
              <StarInput
                legend={<b>{name}</b>}
                value={draft.rating}
                required={false}
                onChange={(rating) => change(product.productId, { rating })}
                optionLabel={(stars) => t('stars-option', { stars, name })}
              />
              {draft.rating < 1 ? null : (
                <>
                  {quickTags.offered.length === 0 ? null : (
                    <QuickTagPicker
                      choice={quickTags}
                      value={draft.tags}
                      onChange={(tags) => change(product.productId, { tags })}
                      invalid={refused?.fields.some((field) => field.path === 'tags') ?? false}
                    />
                  )}
                  {draft.titled ? (
                    <div className={titleBad ? 'ac-fld bad' : 'ac-fld'}>
                      <label htmlFor={titleId}>{t('title-for', { name })}</label>
                      <input
                        id={titleId}
                        value={draft.title}
                        aria-invalid={titleBad || undefined}
                        onChange={(event) =>
                          change(product.productId, { title: event.target.value })
                        }
                      />
                    </div>
                  ) : null}
                  {draft.writing ? (
                    <div className={bodyBad ? 'ac-fld bad' : 'ac-fld'}>
                      <label htmlFor={textId}>{t('words', { name })}</label>
                      <textarea
                        id={textId}
                        className="rv-text"
                        rows={3}
                        value={draft.body}
                        aria-invalid={bodyBad || undefined}
                        onChange={(event) =>
                          change(product.productId, { body: event.target.value })
                        }
                      />
                      <small>{tf('body-hint')}</small>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn ghost rv-add-words"
                      onClick={() => change(product.productId, { writing: true })}
                    >
                      {t('add-words')}
                    </button>
                  )}
                  {photosMax > 0 ? (
                    <PhotoPicker
                      max={photosMax}
                      existing={[]}
                      url={ownReviewPhotoUrl}
                      removed={[]}
                      picked={draft.photos}
                      onRemoved={() => undefined}
                      onPicked={(photos) => change(product.productId, { photos })}
                    />
                  ) : null}
                </>
              )}
              {refused === null ? null : (
                <p className="rv-err" role="alert">
                  {te(refused.key)}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {open.length === 0 ? null : (
        <label className="rv-check">
          <input
            type="checkbox"
            checked={anonymous}
            onChange={(event) => setAnonymous(event.target.checked)}
          />
          <span>
            {tf('anonymous')}
            <small>{tf('anonymous-hint')}</small>
          </span>
        </label>
      )}
      {!order.rateSeller ? null : sellerState?.kind === 'saved' ? (
        <p className="rv-order-item done">
          <b>{t('seller-title', { seller: sellerName })}</b>{' '}
          <span className="ac-badge ok">{t('item-saved')}</span>
        </p>
      ) : (
        <section className="rv-order-seller" aria-labelledby={`${id}-seller`}>
          <h4 id={`${id}-seller`}>{t('seller-title', { seller: sellerName })}</h4>
          <small>{t('seller-hint')}</small>
          <SellerRatingFields
            value={seller}
            onChange={(value) => {
              setSeller(value);
              setSellerMissing(false);
            }}
            missing={sellerMissing}
          />
          {sellerState?.kind === 'refused' ? (
            <p className="rv-err" role="alert">
              {te(sellerState.key)}
            </p>
          ) : null}
        </section>
      )}
      {problem === null ? null : (
        <p className="rv-err" role="alert">
          {t(problem)}
        </p>
      )}
      <div className="ac-acts">
        <button className="btn" type="submit" aria-disabled={busy || undefined}>
          {busy ? tf('saving') : t('submit')}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          {tf('cancel')}
        </button>
      </div>
    </form>
  );
}
