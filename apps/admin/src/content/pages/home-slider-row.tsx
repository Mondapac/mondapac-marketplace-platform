'use client';

import { LinkButton } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { orderReadPath, placeFromSearch, type OrderView } from '../slides/slide-order.ts';
import { SLIDES_PATH } from '../slides/slide-types.ts';
import type { PageDetail } from './page-types.ts';

// The slider at the top of the home page is not a module of the page yet: the buyer site draws the
// live slides of the position `home.hero` above everything else. This row says so in the page
// editor, where the part "Top" would otherwise look empty. It only reads; slides are changed on
// the Slides page. It goes away when the slider becomes a module of the page.

const HOME_SLIDER = placeFromSearch({ position: 'home.hero' });

export const isHomePage = (page: PageDetail): boolean => page.systemKey === 'home';

/**
 * Whether the published home page holds a banner buyers can see: with no live slide, the first one
 * stands in for the slider (apps/web home-source.ts). A home page never published has none.
 */
export function hasLiveBanner(page: PageDetail): boolean {
  if (page.published === null) return false;
  const hidden = new Set(
    Object.values(page.published.layout ?? {})
      .flat()
      .filter((section) => !section.shown)
      .flatMap((section) => section.columns.flatMap((column) => column.modules)),
  );
  return Object.values(page.published.placements)
    .flat()
    .some((entry) => entry.module === 'banner' && entry.enabled && !hidden.has(entry.id));
}

type Count =
  | { readonly state: 'loading' | 'failed' }
  | { readonly state: 'ready'; readonly live: number; readonly max: number };

/** The live slides of the home slider now; `enabled` is false without the slide read key. */
function useHomeSlides(enabled: boolean): Count {
  const [count, setCount] = useState<Count>({ state: 'loading' });
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void (async () => {
      const result = await callApi<OrderView>('GET', orderReadPath(HOME_SLIDER)).catch(() => null);
      if (!current) return;
      const slides: unknown = result?.ok === true ? result.body.slides : null;
      if (result?.ok !== true || !Array.isArray(slides)) {
        setCount({ state: 'failed' });
        return;
      }
      setCount({
        state: 'ready',
        live: result.body.slides.filter((slide) => slide.status === 'live').length,
        max: result.body.maxActive,
      });
    })();
    return () => {
      current = false;
    };
  }, [enabled]);
  return count;
}

/** The row above the parts of the home page: how many slides are live, and the way to Slides. */
export function HomeSliderRow({
  page,
  canReadSlides,
}: {
  readonly page: PageDetail;
  /** Without the slide read key the row only says what the slider is: no count and no link. */
  readonly canReadSlides: boolean;
}) {
  const t = useTranslations('content.pages.editor.home-slider');
  const count = useHomeSlides(canReadSlides);
  const words =
    count.state !== 'ready'
      ? t(count.state)
      : count.live === 0
        ? t(hasLiveBanner(page) ? 'none-banner' : 'none')
        : count.live > count.max
          ? t('live-over', { count: count.live, max: count.max })
          : t('live', { count: count.live });
  return (
    <section
      aria-label={t('title')}
      className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg border border-dashed border-line bg-surface p-4"
    >
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        {canReadSlides ? (
          <p role="status" className="text-sm font-medium text-fg" data-home-slider={count.state}>
            {words}
          </p>
        ) : null}
        <p className="text-sm text-fg-muted">{t('place')}</p>
      </div>
      {canReadSlides ? (
        <LinkButton variant="secondary" href={SLIDES_PATH}>
          {t('open')}
        </LinkButton>
      ) : null}
    </section>
  );
}
