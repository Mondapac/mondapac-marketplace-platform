'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useStore } from '../shell/store-context.tsx';
import { readToReview } from './reviews-api.ts';
import type { ToReviewProduct } from './reviews-model.ts';

/**
 * "Be the first to review" (reviews v2 phase 5b): on a product that has no published review yet,
 * a signed-in buyer who bought it, had it delivered and may still review it is invited to write
 * the first review. Who may review comes from the buyer's own `GET reviews/me/to-review`, so the
 * invite asks every such buyer alike and never shows to anyone else; it only links to the form and
 * posts nothing. Quiet when signed out, in sample mode, or when the read fails.
 */
export function FirstReviewInvite({
  productId,
  section = false,
}: {
  readonly productId: string;
  /** Drawn alone on the page (a product with no review): inside its own "Reviews" section. */
  readonly section?: boolean;
}) {
  const t = useTranslations('reviews.first-invite');
  const tr = useTranslations('reviews');
  const { live, customer } = useStore();
  const [item, setItem] = useState<ToReviewProduct | null>(null);
  const signedIn = customer !== null;

  useEffect(() => {
    setItem(null);
    if (!live || !signedIn) return;
    let gone = false;
    void readToReview().then((answer) => {
      if (gone || answer.kind !== 'ok') return;
      const wanted = productId.toLowerCase();
      // The same product bought twice: the order whose review window closes first.
      const match = answer.value.products
        .filter((product) => product.productId.toLowerCase() === wanted)
        .sort((a, b) => a.windowEndsAt.localeCompare(b.windowEndsAt))[0];
      setItem(match ?? null);
    });
    return () => {
      gone = true;
    };
  }, [live, signedIn, productId]);

  if (item === null) return null;
  const invite = (
    <aside className="rv-invite" aria-labelledby="rv-invite-title">
      <b id="rv-invite-title">{t('title')}</b>
      <p>{t('body')}</p>
      <Link className="btn" href={firstReviewLinkOf(item)}>
        {t('action')}
      </Link>
    </aside>
  );
  if (!section) return invite;
  return (
    <section className="sec rv" id="reviews" aria-labelledby="reviews-title">
      <h2 id="reviews-title">{tr('title')}</h2>
      {invite}
    </section>
  );
}

/** The buyer's Reviews page opened on this order and product; a pointer only, it posts nothing. */
export function firstReviewLinkOf(item: Pick<ToReviewProduct, 'sellerOrderId' | 'productId'>) {
  const query = new URLSearchParams({ order: item.sellerOrderId, product: item.productId });
  return `/account/reviews?${query.toString()}`;
}
