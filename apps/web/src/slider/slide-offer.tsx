'use client';

import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../format/money.ts';
import { dateLocale } from '../i18n/locale.ts';
import type { SlideOfferLine } from '../storefront/types.ts';

/**
 * The offer line of a slide that follows an offer (slider PR 1.5): written here from the offer's
 * own facts, never from the admin's words. A special shows its price ("From" when the units differ)
 * with the was price struck through; a platform offer shows its reward and every condition. The
 * end is written in the offer's zone.
 */
export function SlideOffer({ line }: { readonly line: SlideOfferLine }) {
  const t = useTranslations('slider');
  const format = useFormatter();
  const locale = useLocale();
  const money = (value: { amount: number; currency: string }) => formatMoney(value, locale);
  const ends =
    line.endsAt === null
      ? null
      : t('offer-ends', {
          // The end is the first moment it no longer runs: the last day is the one just before it.
          date: new Intl.DateTimeFormat(dateLocale(locale), {
            dateStyle: 'medium',
            timeZone: line.timeZone,
          }).format(new Date(Date.parse(line.endsAt) - 1)),
        });
  if (line.kind === 'price') {
    return (
      <span className="sld-offer" data-offer="price">
        {/* Each phrase is isolated, so an amount keeps its order in either direction. */}
        <b>
          <bdi>{t(line.from ? 'offer-from' : 'offer-now', { price: money(line.price) })}</bdi>
        </b>
        {line.was === null ? null : (
          <s>
            <bdi>{t('offer-was', { price: money(line.was) })}</bdi>
          </s>
        )}
        {ends === null ? null : <small className="num">{ends}</small>}
      </span>
    );
  }
  const reward =
    line.reward.kind === 'percent'
      ? t('offer-percent', {
          percent: format.number(line.reward.bps / 10_000, {
            style: 'percent',
            maximumFractionDigits: 2,
          }),
        })
      : t('offer-fixed', { amount: money(line.reward.amount) });
  const conditions = [
    line.cap === null ? null : t('offer-cap', { amount: money(line.cap) }),
    line.minSpend === null ? null : t('offer-min', { amount: money(line.minSpend) }),
    line.audience === 'everyone'
      ? null
      : line.audience === 'returning' && line.returningMinDays !== null
        ? t('offer-returning-days', { days: line.returningMinDays })
        : t(`offer-${line.audience}`),
    line.oncePerCustomer ? t('offer-once') : null,
    line.limitedAreas ? t('offer-areas') : null,
    line.limitedItems ? t('offer-items') : null,
  ].filter((part): part is string => part !== null);
  return (
    <span className="sld-offer" data-offer="reward">
      <b>
        <bdi>{reward}</bdi>
      </b>
      {conditions.length === 0 ? null : (
        <small>
          {conditions.map((part, index) => (
            <bdi key={part}>
              {index === 0 ? '' : ' · '}
              {part}
            </bdi>
          ))}
        </small>
      )}
      {ends === null ? null : <small className="num">{ends}</small>}
    </span>
  );
}
