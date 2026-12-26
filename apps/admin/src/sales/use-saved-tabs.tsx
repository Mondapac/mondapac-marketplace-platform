'use client';

import type { SuperListQuery } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { andText } from '../shared/intl.ts';
import { SalesSavedViews } from './sales-saved-views.tsx';
import { useSavedFilters } from './sales-saved.ts';

/** How one list turns its query into the closed document a saved filter keeps, and back. */
export interface SavedTabsOptions<Q, P> {
  readonly listKey: string;
  readonly idPrefix: string;
  readonly csrfToken: string;
  readonly list: Pick<SuperListQuery<Q>, 'query' | 'savedId' | 'forgetSaved' | 'openSaved'>;
  readonly payloadOf: (query: Q) => P;
  readonly queryOf: (payload: P) => Q;
  /** Runs when a saved tab opens (a list started from a link forgets the link). */
  readonly onOpen?: () => void;
}

/**
 * The saved filters of a super list as tabs after its built-in ones: the tabs, the Manage filters
 * link, the Save filter link and the two dialogs. Until the lists route answers for the list there
 * is nothing to show, so every control stays hidden.
 */
export function useSavedTabs<Q, P>({
  listKey,
  idPrefix,
  csrfToken,
  list,
  payloadOf,
  queryOf,
  onOpen,
}: SavedTabsOptions<Q, P>) {
  const ts = useTranslations('sales-lists.saved');
  const locale = useLocale();
  const { query, savedId, forgetSaved, openSaved } = list;
  const { saved, reload } = useSavedFilters<P>(listKey);
  const [dialog, setDialog] = useState<'save' | 'manage' | null>(null);

  // A saved tab that was deleted (here or by its owner) is no longer the one on show.
  useEffect(() => {
    if (savedId !== null && saved !== null && !saved.items.some((item) => item.id === savedId)) {
      forgetSaved();
    }
  }, [saved, savedId, forgetSaved]);

  const open = (id: string, payload: P) => {
    openSaved(id, queryOf(payload));
    onOpen?.();
  };

  return {
    items: (saved?.items ?? []).map((item) => ({ id: item.id, label: item.name })),
    /** Opens the saved tab with this id; false when the id is a built-in tab. */
    select: (id: string): boolean => {
      const filter = saved?.items.find((item) => item.id === id);
      if (filter === undefined) return false;
      open(id, filter.payload);
      return true;
    },
    manage:
      saved === null ? null : { label: ts('manage-link'), onClick: () => setDialog('manage') },
    /** Save filter is offered on a built-in tab only; the list says when there is a filter to keep. */
    save:
      saved === null || savedId !== null
        ? null
        : { label: ts('save-link'), onClick: () => setDialog('save') },
    /**
     * The two dialogs; `summary` says in words what the filter holds. `chipKeys` are the chips on
     * show: a search or the seller of a link is never saved, and the dialog says so.
     */
    dialogs: (summary: string, chipKeys: readonly string[]): ReactNode => {
      const leftOut = [
        ...(chipKeys.includes('search') ? [ts('left-out.search')] : []),
        ...(chipKeys.includes('sellerId') ? [ts('left-out.seller')] : []),
      ];
      return saved === null ? null : (
        <SalesSavedViews
          dialog={dialog}
          onClose={() => setDialog(null)}
          listKey={listKey}
          payload={payloadOf(query)}
          summary={
            leftOut.length === 0
              ? summary
              : ts('summary-left-out', { summary, what: andText(leftOut, locale) })
          }
          saved={saved}
          csrfToken={csrfToken}
          idPrefix={idPrefix}
          onSaved={(filter) => {
            void reload().then((items) => {
              // Only a filter that is in the reloaded list can be the tab on show.
              if (items?.some((item) => item.id === filter.id) === true)
                open(filter.id, filter.payload);
            });
          }}
          onChanged={() => void reload()}
        />
      );
    },
  };
}
