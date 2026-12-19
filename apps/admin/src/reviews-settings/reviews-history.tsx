'use client';

import { useTranslations } from 'next-intl';
import { SettingHistoryCards } from '../shared/setting-history-cards.tsx';
import { HISTORY_CODES, REVIEWS_HISTORY_PATH, historyOf } from './types.ts';

/**
 * The History tab: the changes of one reviews setting (the emergency stop first; chips choose
 * which), newest first, each a collapsed card with who changed it, when, from what to what and
 * the note, twenty at a time with "Show older" (revision history phase 3). Read-only: a change is
 * made on the other tabs and audited there. `version` keeps the list in step after a save.
 */
export function ReviewsHistory({
  labelOf,
  valueOf,
  version,
}: {
  readonly labelOf: (code: string) => string;
  readonly valueOf: (code: string, value: string) => string;
  readonly version: number;
}) {
  const t = useTranslations('reviews-settings.history');
  return (
    <SettingHistoryCards
      path={REVIEWS_HISTORY_PATH}
      codes={HISTORY_CODES}
      labelOf={labelOf}
      valueOf={(code, value) => (value === null ? t('initial') : valueOf(code, value))}
      parse={historyOf}
      reloadKey={version}
    />
  );
}
