'use client';

import { Button, CheckboxRow, SearchField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { departmentsOf, isInherited, toggleBranch } from './activity-tree.ts';
import type { ActivityBranch } from './types.ts';
import { numberFormat } from '../shared/intl.ts';

/**
 * The categories an activity reaches, as a tree of checkboxes (several choices from one list):
 * departments (level 1) and the categories under them (level 2), each with how many categories
 * lie below it and how many published products it reaches. Ticking a department reaches all of
 * it, so its categories show as ticked and "inherited"; a department with only some categories
 * ticked opens to show them. A search keeps the matching branches open.
 */
export function ActivityCategoryTree({
  branches,
  links,
  readOnly,
  error,
  onChange,
}: {
  readonly branches: readonly ActivityBranch[];
  readonly links: readonly string[];
  readonly readOnly: boolean;
  readonly error?: string;
  readonly onChange: (links: readonly string[]) => void;
}) {
  const t = useTranslations('business-activities.page.tree');
  const locale = useLocale();
  const number = useMemo(() => numberFormat(locale, {}), [locale]);
  const [search, setSearch] = useState('');
  const ticked = useMemo(() => new Set(links), [links]);
  // A department with some of its categories ticked starts open.
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        branches
          .filter((entry) => entry.parentId !== null && ticked.has(entry.id))
          .map((entry) => entry.parentId as string),
      ),
  );
  const shown = departmentsOf(branches, search);
  const searching = search.trim() !== '';

  const countText = (branch: ActivityBranch) =>
    t('counts', {
      categories: number.format(branch.categoryCount),
      categoryCount: branch.categoryCount,
      products: number.format(branch.publishedProducts),
      productCount: branch.publishedProducts,
    });
  const set = (id: string, checked: boolean) =>
    onChange(toggleBranch(links, branches, id, checked));

  return (
    <div className="flex flex-col gap-3">
      <SearchField
        label={t('search')}
        placeholder={t('search')}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {shown.length === 0 ? (
        <p className="text-sm text-fg-muted">{searching ? t('no-match') : t('empty')}</p>
      ) : (
        <ul
          className="m-0 flex list-none flex-col divide-y divide-line p-0"
          aria-label={t('label')}
        >
          {shown.map(({ department, children }) => {
            const expanded = searching || open.has(department.id);
            const listId = `branches-${department.id}`;
            return (
              <li key={department.id} className="py-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <CheckboxRow
                      touch
                      label={department.name}
                      help={countText(department)}
                      checked={ticked.has(department.id)}
                      disabled={readOnly}
                      onChange={(event) => set(department.id, event.target.checked)}
                    />
                  </div>
                  {children.length === 0 || searching ? null : (
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-expanded={expanded}
                      aria-controls={listId}
                      aria-label={t(expanded ? 'hide' : 'show', { name: department.name })}
                      onClick={() =>
                        setOpen((current) => {
                          const next = new Set(current);
                          if (next.has(department.id)) next.delete(department.id);
                          else next.add(department.id);
                          return next;
                        })
                      }
                    >
                      {t(expanded ? 'hide-short' : 'show-short', { count: children.length })}
                    </Button>
                  )}
                </div>
                {expanded && children.length > 0 ? (
                  <ul id={listId} className="m-0 mt-1 flex list-none flex-col gap-1 py-0 ps-7">
                    {children.map((child) => {
                      const inherited = isInherited(child, ticked);
                      return (
                        <li key={child.id}>
                          <CheckboxRow
                            touch
                            label={inherited ? t('inherited', { name: child.name }) : child.name}
                            help={countText(child)}
                            checked={inherited || ticked.has(child.id)}
                            disabled={readOnly || inherited}
                            onChange={(event) => set(child.id, event.target.checked)}
                          />
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <p className="m-0 text-sm text-fg-muted">{t('help')}</p>
      {error === undefined ? null : (
        <p role="alert" className="m-0 text-sm text-critical-fg">
          {error}
        </p>
      )}
    </div>
  );
}
