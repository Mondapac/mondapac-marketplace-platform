'use client';

import { SegmentedControl } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  PERFORMANCE_SPANS,
  clickRate,
  fallbackRate,
  readShowcaseStats,
  statsSpan,
  type PerformanceSpan,
  type ShowcaseStats,
  type ShowcaseStatsStore,
} from './showcase-stats.ts';

/** One number of a list row (views or clicks over the list's span), read through the page's store. */
export function ShowcaseStatCell({
  store,
  showcaseId,
  kind,
}: {
  readonly store: ShowcaseStatsStore;
  readonly showcaseId: string;
  readonly kind: 'impressions' | 'clicks' | 'cartAdds' | 'fallbackRate';
}) {
  const t = useTranslations('content.showcases.stats');
  const locale = useLocale();
  useEffect(() => store.want(showcaseId), [store, showcaseId]);
  const value = useSyncExternalStore(
    store.subscribe,
    () => store.get(showcaseId),
    () => 'loading' as const,
  );
  if (value === 'loading') {
    return (
      <span className="text-fg-muted" aria-label={t('loading')}>
        …
      </span>
    );
  }
  if (value === 'failed') {
    // Said in words too (a touch screen has no tooltip; a reader would hear only a dash).
    return (
      <span className="text-sm text-fg-muted" title={t('failed')}>
        {t('failed-short')}
      </span>
    );
  }
  if (kind === 'fallbackRate') {
    const share = fallbackRate(value);
    return (
      <span className="tabular-nums">
        {share === null
          ? '-'
          : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
              share,
            )}
      </span>
    );
  }
  return <span className="tabular-nums">{new Intl.NumberFormat(locale).format(value[kind])}</span>;
}

type Loaded = { readonly span: PerformanceSpan; readonly stats: ShowcaseStats | null };

/**
 * A showcase's Performance card on its page: views, clicks and click rate over the last 7, 30 or
 * 90 UTC days. Approximate numbers (the card says so): never a ranking or a payout.
 */
export function ShowcasePerformance({
  showcaseId,
  published,
}: {
  readonly showcaseId: string;
  /** Buyers have been shown a version (a live, paused, ended or archived one): there can be numbers. */
  readonly published: boolean;
}) {
  const t = useTranslations('content.showcases.stats');
  const locale = useLocale();
  const [span, setSpan] = useState<PerformanceSpan>('30');
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let current = true;
    void readShowcaseStats([showcaseId], statsSpan(Number(span))).then((answer) => {
      if (current) setLoaded({ span, stats: answer?.get(showcaseId) ?? null });
    });
    return () => {
      current = false;
    };
  }, [showcaseId, span]);

  const numbers = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const percent = useMemo(
    () => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }),
    [locale],
  );
  const pending = loaded === null || loaded.span !== span;
  const stats = pending ? null : loaded.stats;
  const rate = stats === null ? null : clickRate(stats);
  const fallback = stats === null ? null : fallbackRate(stats);

  return (
    <section
      aria-labelledby="showcase-performance"
      aria-busy={pending}
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="showcase-performance" className="text-base font-semibold">
          {t('title')}
        </h2>
        <SegmentedControl
          label={t('span-label')}
          value={span}
          options={PERFORMANCE_SPANS.map((value) => ({ value, label: t(`span.${value}`) }))}
          onChange={(value) => setSpan(value as PerformanceSpan)}
        />
      </div>
      {!pending && stats === null ? (
        <p className="m-0 text-sm text-fg-muted">{t('failed')}</p>
      ) : (
        <dl className="m-0 grid grid-cols-2 gap-4 sm:grid-cols-3">
          {(
            [
              ['views', stats === null ? null : numbers.format(stats.impressions)],
              ['clicks', stats === null ? null : numbers.format(stats.clicks)],
              ['rate', stats === null ? null : rate === null ? '-' : percent.format(rate)],
              ['cart-adds', stats === null ? null : numbers.format(stats.cartAdds)],
              [
                'fallback',
                stats === null ? null : fallback === null ? '-' : percent.format(fallback),
              ],
            ] as const
          ).map(([key, value]) => (
            <div key={key} className="flex min-w-0 flex-col gap-1">
              <dt className="text-sm text-fg-muted">{t(key)}</dt>
              <dd className="m-0 text-xl font-semibold tabular-nums">{value ?? '…'}</dd>
            </div>
          ))}
        </dl>
      )}
      {published ? null : <p className="m-0 text-sm text-fg-muted">{t('not-published')}</p>}
      <p className="m-0 text-sm text-fg-muted">{t('approximate')}</p>
    </section>
  );
}
