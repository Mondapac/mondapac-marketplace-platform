'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { formatNumber } from '../format/number.ts';
import { cardRatingOf } from './card-ratings.ts';
import { averageOf, type CardRating } from './reviews-model.ts';
import { Stars } from './stars.tsx';

/**
 * The stars line of a product card: the average with one decimal and the number of reviews. A
 * product without a review, or reviews switched off, shows nothing at all.
 */
export function CardStars({ productId }: { readonly productId: string }) {
  const t = useTranslations('reviews');
  const locale = useLocale();
  const [rating, setRating] = useState<CardRating | null>(null);
  useEffect(() => {
    let current = true;
    void cardRatingOf(productId).then((found) => {
      if (current) setRating(found);
    });
    return () => {
      current = false;
    };
  }, [productId]);
  if (rating === null) return null;
  const average = averageOf(rating.averageTimes100, locale);
  return (
    <div className="rv-cardline">
      <Stars value={rating.averageTimes100 / 100} label={t('average-label', { average })} />
      <span className="num" aria-label={t('card-count', { count: rating.count })}>
        {average} ({formatNumber(rating.count, locale)})
      </span>
    </div>
  );
}
