'use client';

import { Button, CARD_TABLE, Card, SegmentedControl } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { numberFormat } from '../../shared/intl.ts';
import {
  PERFORMANCE_SPANS,
  clickRate,
  clickShare,
  readSliderStats,
  statsSpan,
  type PerformanceSpan,
  type SliderCounts,
  type SliderStats,
} from './slider-stats.ts';
import { slideName } from './slider-tools.ts';
import type { SliderView } from './slider-types.ts';

type Loaded = { readonly span: PerformanceSpan; readonly stats: SliderStats | null };
const NO_COUNTS: SliderCounts = { impressions: 0, clicks: 0 };
const noStats = (sliderId: string): SliderStats => ({
  sliderId,
  ...NO_COUNTS,
  phone: NO_COUNTS,
  desktop: NO_COUNTS,
  slides: [],
  days: [],
});

/**
 * A slider's Performance tab (slider PR 4.1): times its slides were seen and clicked over the last
 * 7, 28 or 90 UTC days, with the click rate on phones and on desktops per slide. Slides of the
 * published version come in their order; slides removed since are summed in one row. Approximate
 * numbers (the tab says so): never a ranking or a payout.
 */
export function SliderPerformance({ view }: { readonly view: SliderView }) {
  const t = useTranslations('content.sliders.stats');
  const tSlider = useTranslations('content.sliders');
  const locale = useLocale();
  const [span, setSpan] = useState<PerformanceSpan>('28');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // Try again reads the same span once more.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void readSliderStats([view.id], statsSpan(Number(span))).then((answer) => {
      // An answer without this slider means it was not seen in the span: zeros, not a failure.
      if (current)
        setLoaded({
          span,
          stats: answer === null ? null : (answer.get(view.id) ?? noStats(view.id)),
        });
    });
    return () => {
      current = false;
    };
  }, [view.id, span, attempt]);

  const numbers = useMemo(() => numberFormat(locale), [locale]);
  const percent = useMemo(
    () => numberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }),
    [locale],
  );
  const rateText = (counts: SliderCounts) => {
    const rate = clickRate(counts);
    return rate === null ? '-' : percent.format(rate);
  };
  const pending = loaded === null || loaded.span !== span;
  const stats = pending ? null : loaded.stats;
  // The slides buyers are shown, in their order; the draft's when nothing is published yet.
  const slides = (view.published ?? view.draft).document.slides;
  const first = slides[0];
  const share = stats === null || first === undefined ? null : clickShare(stats, first.id);

  const rows = useMemo(() => {
    if (stats === null) return [];
    const byId = new Map(stats.slides.map((entry) => [entry.slideId, entry] as const));
    const known = new Set(slides.map((slide) => slide.id));
    const shown = slides.map((slide, index) => {
      const entry = byId.get(slide.id);
      return {
        key: slide.id,
        name: slideName(slide, index, tSlider),
        position: String(index + 1),
        counts: entry ?? NO_COUNTS,
        phone: entry?.phone ?? NO_COUNTS,
        desktop: entry?.desktop ?? NO_COUNTS,
      };
    });
    const gone = stats.slides.filter((entry) => !known.has(entry.slideId));
    if (gone.length === 0) return shown;
    const sum = (pick: (entry: (typeof gone)[number]) => SliderCounts): SliderCounts => ({
      impressions: gone.reduce((total, entry) => total + pick(entry).impressions, 0),
      clicks: gone.reduce((total, entry) => total + pick(entry).clicks, 0),
    });
    return [
      ...shown,
      {
        key: 'earlier',
        name: t('earlier', { count: gone.length }),
        position: '-',
        counts: sum((entry) => entry),
        phone: sum((entry) => entry.phone),
        desktop: sum((entry) => entry.desktop),
      },
    ];
  }, [stats, slides, t, tSlider]);

  const totals = [
    ['shown', stats === null ? null : numbers.format(stats.impressions)],
    ['clicks', stats === null ? null : numbers.format(stats.clicks)],
    ['rate', stats === null ? null : rateText(stats)],
    ['first-share', stats === null ? null : share === null ? '-' : percent.format(share)],
  ] as const;
  const columns = ['slide', 'position', 'seen', 'clicks', 'rate', 'phone', 'desktop'] as const;

  return (
    <Card>
      <section
        aria-labelledby="slider-performance"
        aria-busy={pending}
        className="flex min-w-0 flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="slider-performance" className="text-base font-semibold">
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
          <div className="flex flex-wrap items-center gap-3">
            <p className="m-0 text-sm text-fg-muted">{t('failed')}</p>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setLoaded(null);
                setAttempt((n) => n + 1);
              }}
            >
              {t('retry')}
            </Button>
          </div>
        ) : (
          <>
            <dl className="m-0 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {totals.map(([key, value]) => (
                <div key={key} className="flex min-w-0 flex-col gap-1">
                  <dt className="text-sm text-fg-muted">{t(key)}</dt>
                  <dd className="m-0 text-xl font-semibold tabular-nums">{value ?? '…'}</dd>
                </div>
              ))}
            </dl>
            {rows.length === 0 ? null : (
              <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
                <table className={CARD_TABLE.table}>
                  <caption className="sr-only">{t('table')}</caption>
                  <thead className={CARD_TABLE.head}>
                    <tr>
                      {columns.map((column) => (
                        <th
                          key={column}
                          scope="col"
                          className={`px-4 py-3 font-medium ${column === 'slide' ? 'text-start' : 'lg:text-end lg:rtl:text-start'}`}
                        >
                          {t(`col.${column}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className={CARD_TABLE.body}>
                    {rows.map((row) => (
                      <tr key={row.key} className={CARD_TABLE.row}>
                        <th scope="row" className={`${CARD_TABLE.cell} text-start font-medium`}>
                          <span className="break-words">
                            <bdi>{row.name}</bdi>
                          </span>
                        </th>
                        {(
                          [
                            ['position', row.position],
                            ['seen', numbers.format(row.counts.impressions)],
                            ['clicks', numbers.format(row.counts.clicks)],
                            ['rate', rateText(row.counts)],
                            ['phone', rateText(row.phone)],
                            ['desktop', rateText(row.desktop)],
                          ] as const
                        ).map(([column, value]) => (
                          <td
                            key={column}
                            className={`${CARD_TABLE.labelled} tabular-nums lg:text-end lg:rtl:text-start`}
                            data-label={t(`col.${column}`)}
                          >
                            {value}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
        {view.published === null ? (
          <p className="m-0 text-sm text-fg-muted">{t('not-published')}</p>
        ) : null}
        <p className="m-0 text-sm text-fg-muted">{t('approximate')}</p>
      </section>
    </Card>
  );
}
