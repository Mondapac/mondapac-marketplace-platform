'use client';

import { ChartEmpty, ChartError, ChartSkeleton, LineAreaChart } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { dateFormat, numberFormat } from '../../shared/intl.ts';
import {
  PERFORMANCE_DAYS,
  readPopupPerformance,
  shareOf,
  type PopupPerformanceNumbers,
} from './popup-stats.ts';

const CHART_HEIGHT = 200;

interface Change {
  /** 1: up, -1: down, 0: the same once rounded. */
  readonly direction: number;
  /** The size of the change, without a sign ("12%", "0.9 pt"). */
  readonly size: string;
}

/**
 * A popup's Performance card (popup upgrade PR 2.1): times shown, the share that used the button and
 * that closed it, and the share shown on phones, over the last 14 finished UTC days, compared with
 * the 14 days before, with a chart of the times shown per day. Approximate numbers (the card says so):
 * never an order of popups or a payout. `everLive`: a version was approved once; before that there
 * is nothing to read.
 */
export function PopupPerformance({
  popupId,
  everLive,
}: {
  readonly popupId: string;
  readonly everLive: boolean;
}) {
  const t = useTranslations('content.popups.stats');
  const locale = useLocale();
  // undefined: not read yet; null: the read failed.
  const [numbers, setNumbers] = useState<PopupPerformanceNumbers | null | undefined>(undefined);
  // Try again reads the same days once more.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!everLive) return;
    let current = true;
    void readPopupPerformance(popupId).then((answer) => {
      if (current) setNumbers(answer);
    });
    return () => {
      current = false;
    };
  }, [popupId, everLive, attempt]);

  const format = useMemo(() => {
    const whole = numberFormat(locale);
    const percent = numberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
    const point = numberFormat(locale, { maximumFractionDigits: 1 });
    const day = dateFormat(locale, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
    return {
      whole: (value: number) => whole.format(value),
      share: (value: number | null) => (value === null ? '-' : percent.format(value)),
      points: (value: number) => point.format(value),
      day: (value: string) => day.format(new Date(value)),
    };
  }, [locale]);

  const change = (difference: number, size: string, zero: string): Change => ({
    direction: size === zero ? 0 : Math.sign(difference),
    size,
  });
  /** The change of a share, in points; null when either period was never shown. */
  const pointsBetween = (now: number | null, was: number | null): Change | null =>
    now === null || was === null
      ? null
      : change(
          now - was,
          t('points', { value: format.points(Math.abs(now - was) * 100) }),
          t('points', { value: format.points(0) }),
        );

  const tiles = (
    current: PopupPerformanceNumbers['current'],
    before: PopupPerformanceNumbers['before'],
  ): readonly (readonly [string, string, Change | null])[] => {
    const grown = shareOf(current.shown - before.shown, before.shown);
    const used = shareOf(current.used, current.shown);
    const closed = shareOf(current.closed, current.shown);
    return [
      [
        'shown',
        t('about', { value: format.whole(current.shown) }),
        grown === null ? null : change(grown, format.share(Math.abs(grown)), format.share(0)),
      ],
      ['used', format.share(used), pointsBetween(used, shareOf(before.used, before.shown))],
      ['closed', format.share(closed), pointsBetween(closed, shareOf(before.closed, before.shown))],
      ['phones', format.share(shareOf(current.onPhones, current.shown)), null],
    ];
  };

  const points = (days: readonly { readonly day: string; readonly shown: number }[]) =>
    days.map(({ day, shown }) => ({ label: format.day(day), value: shown }));

  let content;
  if (!everLive) {
    content = <ChartEmpty height={96} message={t('none')} />;
  } else if (numbers === undefined) {
    content = <ChartSkeleton height={CHART_HEIGHT} />;
  } else if (numbers === null) {
    content = (
      <ChartError
        height={96}
        message={t('failed')}
        retryLabel={t('retry')}
        onRetry={() => {
          setNumbers(undefined);
          setAttempt((n) => n + 1);
        }}
      />
    );
  } else if (numbers.current.shown === 0 && numbers.before.shown === 0) {
    content = <ChartEmpty height={96} message={t('quiet', { days: PERFORMANCE_DAYS * 2 })} />;
  } else {
    const { current, before } = numbers;
    content = (
      <>
        <dl className="m-0 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {tiles(current, before).map(([key, value, difference]) => (
            <div key={key} className="flex min-w-0 flex-col gap-1">
              <dt className="text-sm text-fg-muted">{t(key)}</dt>
              <dd className="m-0 text-xl font-semibold tabular-nums">{value}</dd>
              {difference === null ? null : (
                <dd className="m-0 text-sm text-fg-muted tabular-nums">
                  <span aria-hidden="true">
                    {difference.direction === 0
                      ? t('same')
                      : `${difference.direction > 0 ? '▲' : '▼'} ${difference.size}`}
                  </span>
                  <span className="sr-only">
                    {t('change', {
                      direction:
                        difference.direction === 0
                          ? 'same'
                          : difference.direction > 0
                            ? 'up'
                            : 'down',
                      size: difference.size,
                      days: PERFORMANCE_DAYS,
                    })}
                  </span>
                </dd>
              )}
            </div>
          ))}
        </dl>
        <LineAreaChart
          title={t('chart', { days: PERFORMANCE_DAYS })}
          points={points(current.days)}
          {...(before.shown === 0
            ? {}
            : {
                compare: points(before.days),
                compareLabel: t('before', { days: PERFORMANCE_DAYS }),
              })}
          seriesLabel={t('last', { days: PERFORMANCE_DAYS })}
          formatValue={format.whole}
          height={CHART_HEIGHT}
          labels={{
            viewAsTable: t('as-table'),
            viewAsChart: t('as-chart'),
            dateColumn: t('day'),
          }}
        />
      </>
    );
  }

  return (
    <section
      aria-labelledby="popup-performance"
      aria-busy={everLive && numbers === undefined}
      className="flex min-w-0 scroll-mt-18 flex-col gap-4 rounded-lg border border-line bg-surface p-4 sm:p-6 lg:scroll-mt-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="popup-performance" tabIndex={-1} className="text-base font-semibold outline-none">
          {t('title')}
        </h2>
        <p className="m-0 text-sm text-fg-muted">{t('period', { days: PERFORMANCE_DAYS })}</p>
      </div>
      {content}
      <p className="m-0 text-sm text-fg-muted">{t('approximate')}</p>
    </section>
  );
}
