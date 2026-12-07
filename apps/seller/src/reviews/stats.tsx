import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { numberFormat } from '../shared/intl.ts';
import type { ArrivalReason, ReviewStats } from './types.ts';

/** Seconds as the largest whole unit that reads well: minutes, hours or days. */
function waitOf(seconds: number): {
  readonly unit: 'minutes' | 'hours' | 'days';
  readonly n: number;
} {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return { unit: 'minutes', n: minutes };
  const hours = Math.round(minutes / 60);
  if (hours < 48) return { unit: 'hours', n: hours };
  return { unit: 'days', n: Math.round(hours / 24) };
}

function Tile({
  label,
  value,
  detail,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly detail: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-line bg-surface p-4">
      <dt className="text-sm font-medium text-fg-muted">{label}</dt>
      <dd className="m-0 flex flex-col gap-1">
        <span className="text-2xl font-semibold text-fg">{value}</span>
        <span className="text-sm text-fg-muted">{detail}</span>
      </dd>
    </div>
  );
}

/**
 * The numbers on top of the Reviews page (reviews v2 phase 7): the average rating of the last 30
 * and 90 days, the share of reviews the shop has answered with its average reply time, and the
 * share of rated orders that arrived in good order with the reasons given. Plain text with the
 * number as the signal, never colour alone. The arrival share waits for the Market's minimum of
 * answers and says so, so a shop never reads one buyer's answer out of it.
 */
export function ReviewsStats({ stats }: { readonly stats: ReviewStats }) {
  const t = useTranslations('reviews.stats');
  const locale = useLocale();
  const stars = numberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const percent = numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
  const whole = numberFormat(locale, { maximumFractionDigits: 0 });

  const rating = (days: number) => {
    const window = stats.windows.find((w) => w.days === days);
    const average = window?.averageHundredths ?? null;
    return (
      <Tile
        key={days}
        label={t('rating.label', { days })}
        value={
          average === null ? t('none') : t('rating.value', { value: stars.format(average / 100) })
        }
        detail={t('rating.detail', { count: window?.reviews ?? 0 })}
      />
    );
  };

  const { answers, arrival } = stats;
  const wait = answers.averageReplySeconds === null ? null : waitOf(answers.averageReplySeconds);
  return (
    <section aria-label={t('title')} className="mb-4">
      <dl className="m-0 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {rating(30)}
        {rating(90)}
        <Tile
          label={t('answered.label', { days: answers.days })}
          value={
            answers.answeredBasisPoints === null
              ? t('none')
              : percent.format(answers.answeredBasisPoints / 10000)
          }
          detail={
            <>
              {t('answered.detail', { answered: answers.answered, count: answers.reviews })}
              {wait === null ? null : (
                <>
                  {' · '}
                  {t(`answered.time.${wait.unit}`, { n: wait.n })}
                </>
              )}
            </>
          }
        />
        <Tile
          label={t('arrival.label', { days: arrival.days })}
          value={
            arrival.shown && arrival.okBasisPoints !== null
              ? percent.format(arrival.okBasisPoints / 10000)
              : t('none')
          }
          detail={
            arrival.shown ? (
              arrival.reasons.length === 0 ? (
                t('arrival.no-reasons', { count: arrival.answers })
              ) : (
                <>
                  {t('arrival.answers', { count: arrival.answers })}
                  {' · '}
                  {arrival.reasons
                    .map(
                      (r) =>
                        `${t(`arrival.reason.${r.code satisfies ArrivalReason}`)} ${whole.format(r.count)}`,
                    )
                    .join(' · ')}
                </>
              )
            ) : (
              t('arrival.waiting', { have: arrival.answers, need: arrival.minimumAnswers })
            )
          }
        />
      </dl>
    </section>
  );
}
