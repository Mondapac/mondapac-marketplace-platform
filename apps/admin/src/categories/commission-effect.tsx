'use client';

import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import {
  CATEGORIES_PATH,
  rateWith,
  type CategoriesPage,
} from '../commission-settings/category-types.ts';
import { percentOf } from '../tax/rates.ts';

// What a move does to the commission of the products in it (ADR-0077): a category can have points of its
// own. Shown before the admin confirms, to those who may see the commission.

const MayView = createContext(false);

/** `commission-payouts.market-commission.view`, for the dialogs under it. */
export function CommissionEffects({
  mayView,
  children,
}: {
  readonly mayView: boolean;
  readonly children: ReactNode;
}) {
  return <MayView.Provider value={mayView}>{children}</MayView.Provider>;
}

type Read = CategoriesPage | 'loading' | 'failed';

/**
 * The commission before and after products leave `from` for `to`; `to` null: the top of the tree. With
 * `keepsOwn` the category itself moves, and takes a difference of its own with it.
 */
export function CommissionEffect({
  from,
  to,
  keepsOwn = false,
}: {
  readonly from: string;
  readonly to: string | null;
  readonly keepsOwn?: boolean;
}) {
  const mayView = useContext(MayView);
  const t = useTranslations('categories.commission-effect');
  const locale = useLocale();
  const [read, setRead] = useState<Read>('loading');
  useEffect(() => {
    if (!mayView) return;
    let current = true;
    void callApi<CategoriesPage>('GET', CATEGORIES_PATH).then((result) => {
      if (current) setRead(result.ok ? result.body : 'failed');
    });
    return () => {
      current = false;
    };
  }, [mayView]);
  if (!mayView || read === 'loading') return null;
  if (read === 'failed') return <Banner tone="attention">{t('unknown')}</Banner>;
  const own = read.differences.find(({ categoryId }) => categoryId === from)?.differenceBps ?? null;
  if (keepsOwn && own !== null) return null;
  const pointsOf = (id: string | null) =>
    read.categories.find((category) => category.id === id)?.effectiveBps ?? 0;
  const before = rateWith(read, pointsOf(from));
  const after = rateWith(read, pointsOf(to));
  if (before === after) return null;
  const rates = { before: percentOf(before, locale), after: percentOf(after, locale) };
  return (
    <Banner tone={after > before ? 'attention' : 'info'}>
      <div data-testid="commission-effect">
        {after > before ? t('higher', rates) : t('lower', rates)}
      </div>
    </Banner>
  );
}
