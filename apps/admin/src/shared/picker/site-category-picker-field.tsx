'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { partsText } from '../intl.ts';
import { callApi } from '../../api/client.ts';
import { shortId } from '../short-id.ts';
import { PickerField, type PickerFieldProps } from './picker-field.tsx';

/** One category of the buyer site's tree (`GET catalog/categories`), depth first. */
export interface SiteCategory {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  /** Its address on the buyer site: `/c/<slug>`. */
  readonly slug: string;
  /** Buyers see it in menus: switched on, with products on sale, below a parent they see. */
  readonly inMenu: boolean;
}

export interface SiteCategories {
  readonly state: 'loading' | 'ready' | 'failed';
  readonly rows: readonly SiteCategory[];
  readonly rowOf: (id: string) => SiteCategory | null;
  /** The names above a category, from the top. */
  readonly pathOf: (id: string) => readonly string[];
  readonly retry: () => void;
}

/** The whole category tree of the buyer site, read once when the page opens. */
export function useSiteCategories(): SiteCategories {
  const [read, setRead] = useState<Pick<SiteCategories, 'state' | 'rows'>>({
    state: 'loading',
    rows: [],
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void callApi<{ readonly categories: readonly SiteCategory[] }>(
      'GET',
      'catalog/categories',
    ).then((result) => {
      if (!live) return;
      setRead(
        result.ok
          ? { state: 'ready', rows: result.body.categories }
          : { state: 'failed', rows: [] },
      );
    });
    return () => {
      live = false;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setRead({ state: 'loading', rows: [] });
    setAttempt((n) => n + 1);
  }, []);
  return useMemo(() => {
    const known = new Map(read.rows.map((row) => [row.id, row]));
    const pathOf = (id: string): readonly string[] => {
      const above: string[] = [];
      let parent = known.get(id)?.parentId ?? null;
      while (parent !== null && above.length < 10) {
        const row = known.get(parent);
        if (row === undefined) break;
        above.unshift(row.name);
        parent = row.parentId;
      }
      return above;
    };
    return { ...read, rowOf: (id) => known.get(id) ?? null, pathOf, retry };
  }, [read, retry]);
}

/**
 * Categories an admin picks from the buyer site's tree, any level, each with the path above it and
 * a note when buyers do not see it in menus now. The caller holds the tree
 * ({@link useSiteCategories}). See {@link PickerField}.
 */
export function SiteCategoryPickerField({
  categories,
  ...field
}: Omit<PickerFieldProps, 'kind' | 'source'> & { readonly categories: SiteCategories }) {
  const t = useTranslations('picker');
  const locale = useLocale();
  const offered = useMemo(
    () =>
      categories.rows.map((row): SearchSelectOption => {
        const path = categories.pathOf(row.id);
        return {
          value: row.id,
          label: row.name,
          ...(path.length > 0 ? { description: partsText(path, locale, ' › ') } : {}),
          ...(row.inMenu ? {} : { note: t('not-shown') }),
        };
      }),
    [categories, locale, t],
  );
  const known = useMemo(() => new Map(offered.map((option) => [option.value, option])), [offered]);
  return (
    <PickerField
      {...field}
      kind="category"
      source={{
        optionOf: (id) =>
          known.get(id) ?? {
            value: id,
            label: t('category.unnamed', { id: shortId(id) }),
            ...(categories.state === 'ready' ? { note: t('not-shown') } : {}),
          },
        offered,
        loading: categories.state === 'loading',
        failed:
          categories.state === 'failed'
            ? { text: t('category.failed'), onRetry: categories.retry }
            : undefined,
      }}
    />
  );
}
