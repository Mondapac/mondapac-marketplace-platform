'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { ActivityList, type ActivityListProps } from './activity-list.tsx';
import { ACTIVITY_ADDRESS } from './address.ts';
import { EntryPanel } from './entry-panel.tsx';
import type { ListFilters } from './list-address.ts';
import { EXPORT_PERMISSION, type ActivityRow } from './types.ts';
import { useListAddress } from './use-list-address.ts';

/**
 * Audit Logs › Activity: the list and the record opened beside it. The URL holds the view, the
 * filters and the record. Back closes the drawer, and a linked record opens whatever the list shows.
 */
export function ActivityView({
  search,
  permissionKeys,
  ...list
}: Omit<ActivityListProps, 'start' | 'canExport' | 'onOpen' | 'onQuery'> & {
  /** The query string the page was opened with. */
  readonly search: string;
  readonly permissionKeys: readonly string[];
}) {
  const t = useTranslations('activity-log.list');
  const { start, turn, entry, region, onQuery, onOpen, onClose, onShow } = useListAddress(
    search,
    ACTIVITY_ADDRESS,
  );
  const openRow = useCallback((row: ActivityRow) => onOpen(row.id), [onOpen]);
  const showAll = useCallback((filters: ListFilters) => onShow('all', filters), [onShow]);

  return (
    <>
      <section ref={region} tabIndex={-1} aria-label={t('title')} className="outline-none">
        <ActivityList
          key={turn}
          start={start}
          onOpen={openRow}
          onQuery={onQuery}
          canExport={permissionKeys.includes(EXPORT_PERMISSION)}
          {...list}
        />
      </section>
      <EntryPanel
        entryId={entry}
        zone={list.zone}
        permissionKeys={permissionKeys}
        onClose={onClose}
        onShow={showAll}
      />
    </>
  );
}
