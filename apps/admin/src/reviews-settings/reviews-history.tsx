'use client';

import { Badge, Banner, Select } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatInstant } from '../shared/format.ts';
import { HISTORY_CODES, REVIEWS_HISTORY_PATH, historyOf, type HistoryEntry } from './types.ts';

/**
 * The History tab: the latest changes of one reviews setting (the emergency stop first), newest
 * first, with who changed it, when, from what to what, and the note. Read-only: a change is made
 * on the other tabs and audited there. `version` keeps the list in step after a save.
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
  const locale = useLocale();
  const [code, setCode] = useState<string>(HISTORY_CODES[0] ?? '');
  const [entries, setEntries] = useState<readonly HistoryEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const wanted = useRef(code);

  useEffect(() => {
    wanted.current = code;
    setEntries(null);
    setFailed(false);
    void (async () => {
      const answer = await callApi<unknown>(
        'GET',
        `${REVIEWS_HISTORY_PATH}?code=${encodeURIComponent(code)}`,
      );
      if (!answer.ok && answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      // A slow answer for a setting the admin has moved away from must not show under another one.
      if (wanted.current !== code) return;
      const rows = answer.ok ? historyOf(answer.body) : null;
      if (rows === null) setFailed(true);
      else setEntries(rows);
    })();
  }, [code, version]);

  const shown = (value: string | null) => (value === null ? t('initial') : valueOf(code, value));

  return (
    <div className="flex flex-col gap-4 px-5 py-4">
      <Select
        label={t('setting')}
        options={HISTORY_CODES.map((option) => ({ value: option, label: labelOf(option) }))}
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
      {failed ? <Banner tone="critical">{t('failed')}</Banner> : null}
      {entries === null && !failed ? (
        <p className="text-sm text-fg-muted" role="status">
          {t('loading')}
        </p>
      ) : null}
      {entries !== null && entries.length === 0 ? <p className="text-sm">{t('empty')}</p> : null}
      {entries !== null && entries.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line" aria-label={t('list')}>
          {entries.map((entry) => (
            <li key={entry.version} className="flex flex-col gap-1 py-3 text-sm">
              <p>
                {t('change', {
                  version: entry.version,
                  before: shown(entry.previousValue),
                  after: shown(entry.value),
                })}{' '}
                {entry.current ? <Badge tone="info">{t('current')}</Badge> : null}
              </p>
              <p className="break-words text-fg-muted">
                {t('by-at', {
                  name: entry.changedBy ?? t('unknown'),
                  when: formatInstant(entry.changedAt, locale),
                })}
                {entry.note === null ? '' : ` · ${entry.note}`}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      {entries !== null && entries.length >= 50 ? (
        <p className="text-sm text-fg-muted">{t('capped')}</p>
      ) : null}
    </div>
  );
}
