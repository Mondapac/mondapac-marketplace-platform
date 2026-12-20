'use client';

import { Banner, Button, Dialog, Select } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatInstant } from '../shared/format.ts';
import { AREA_HISTORY_PATH, historyOf, type AreaHistoryEntry } from './types.ts';

const ALL = '';

/**
 * The History of the Service areas page (ADR-0060 phase 2): the newest changes of every area or of
 * one, newest first, at most 50, with who made each and when. Read-only. A slow answer for an
 * area the admin has moved away from is dropped.
 */
export function HistoryDialog({
  areas,
  onClose,
}: {
  /** Every area of the page: code and the name to show. */
  readonly areas: readonly { readonly code: string; readonly name: string }[];
  readonly onClose: () => void;
}) {
  const t = useTranslations('serviceAreas.history');
  const locale = useLocale();
  const [area, setArea] = useState(ALL);
  const [entries, setEntries] = useState<readonly AreaHistoryEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const wanted = useRef(area);
  const nameOf = (code: string) => areas.find((entry) => entry.code === code)?.name ?? code;

  useEffect(() => {
    wanted.current = area;
    setEntries(null);
    setFailed(false);
    void (async () => {
      const path =
        area === ALL ? AREA_HISTORY_PATH : `${AREA_HISTORY_PATH}?area=${encodeURIComponent(area)}`;
      const answer = await callApi<unknown>('GET', path);
      if (!answer.ok && answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      if (wanted.current !== area) return;
      const rows = answer.ok ? historyOf(answer.body) : null;
      if (rows === null) setFailed(true);
      else setEntries(rows);
    })();
  }, [area]);

  function describe(entry: AreaHistoryEntry): string {
    if (entry.change === 'switched') {
      const which = entry.after['switch'] === 'delivery' ? 'delivery' : 'sign-up';
      return t(`switched.${which}-${entry.after['on'] === true ? 'on' : 'off'}`);
    }
    if (entry.change === 'seeded') return t('seeded');
    if (['created', 'postcodes', 'region', 'fleets', 'names', 'archived'].includes(entry.change)) {
      return t(entry.change as 'created');
    }
    return t('other', { change: entry.change });
  }

  return (
    <Dialog
      open
      size="form"
      title={t('title')}
      onClose={onClose}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t('close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Select
          label={t('area')}
          value={area}
          onChange={(event) => setArea(event.target.value)}
          options={[
            { value: ALL, label: t('all') },
            ...areas.map((entry) => ({ value: entry.code, label: entry.name })),
          ]}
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
              <li
                key={`${entry.code}:${entry.version}`}
                className="flex flex-col gap-1 py-3 text-sm"
              >
                <p className="text-fg">
                  {area === ALL ? (
                    <span className="font-medium">{nameOf(entry.code)}: </span>
                  ) : null}
                  {describe(entry)}
                </p>
                <p className="break-words text-fg-muted">
                  {t('by-at', {
                    name: entry.bySystem ? t('system') : (entry.changedBy ?? t('unknown')),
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
    </Dialog>
  );
}
