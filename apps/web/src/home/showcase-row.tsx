'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ArrowRow } from '../slider/arrow-row.tsx';

/** The sliding row of a showcase: a named group of product cards or tiles (../slider/arrow-row.tsx). */
export function ShowcaseRow({
  label,
  tiles = false,
  children,
}: {
  /** The accessible name of the row (the showcase's title). */
  readonly label: string;
  /** Tiles (brands, categories) instead of product cards: narrower items. */
  readonly tiles?: boolean;
  readonly children: ReactNode;
}) {
  const t = useTranslations('home');
  return (
    <ArrowRow
      label={label}
      previous={t('products-previous', { title: label })}
      next={t('products-next', { title: label })}
      className={tiles ? 'sc-row sc-row-tiles' : 'sc-row'}
    >
      {children}
    </ArrowRow>
  );
}
