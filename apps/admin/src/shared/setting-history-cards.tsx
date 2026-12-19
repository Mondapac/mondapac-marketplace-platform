'use client';

import {
  Badge,
  Banner,
  Button,
  relativeTime,
  SettingsHistoryList,
  type SettingsHistoryItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';

/** One change of one Market setting as the settings history routes answer it. */
export interface SettingHistoryEntry {
  readonly code: string;
  readonly version: number;
  /** Null while the default was in force. */
  readonly previousValue: string | null;
  readonly value: string;
  readonly changedAt: string;
  /** The admin's display name; null when unknown. */
  readonly changedBy: string | null;
  readonly note: string | null;
  readonly current: boolean;
}

/** A page of changes; one more than shown is asked for, so "Show older" appears only when there are. */
const PAGE = 20;

export interface SettingHistoryCardsProps {
  /** The page's history route, e.g. `settings/admin/reviews/history`. */
  readonly path: string;
  /** The settings the chips offer, the first one chosen at first. */
  readonly codes: readonly string[];
  readonly labelOf: (code: string) => string;
  /** A value as the page words it; null is the default (before any change). */
  readonly valueOf: (code: string, value: string | null) => string;
  /** The answer checked; null when malformed. */
  readonly parse: (body: unknown) => readonly SettingHistoryEntry[] | null;
  /** Actions on a change's card (Restore), or none. */
  readonly actions?: (entry: SettingHistoryEntry) => ReactNode;
  /** A change of this reads the chosen setting's history again (after a save or a restore). */
  readonly reloadKey?: unknown;
}

/**
 * The History section of a Market settings page (reviews, AI models, AI Gateway; revision history
 * phase 3): chips choose the setting, its changes show as collapsed cards (the newest open) with
 * the version, who, when, the value before and after and the note, twenty at a time with "Show
 * older". A setting chosen while an older answer is on its way never shows that answer.
 */
export function SettingHistoryCards({
  path,
  codes,
  labelOf,
  valueOf,
  parse,
  actions,
  reloadKey,
}: SettingHistoryCardsProps) {
  const t = useTranslations('setting-history');
  const locale = useLocale();
  const [code, setCode] = useState(codes[0] ?? '');
  const [entries, setEntries] = useState<readonly SettingHistoryEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  // Every read carries a ticket; an answer whose ticket is no longer the latest is dropped.
  const ticket = useRef(0);

  const read = useCallback(
    async (wanted: string, before: number | null) => {
      const query = new URLSearchParams({ code: wanted, limit: String(PAGE + 1) });
      if (before !== null) query.set('before', String(before));
      const answer = await callApi<unknown>('GET', `${path}?${query.toString()}`);
      if (!answer.ok && answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return undefined;
      }
      return answer.ok ? parse(answer.body) : null;
    },
    [path, parse],
  );

  useEffect(() => {
    const mine = (ticket.current += 1);
    setEntries(null);
    setFailed(false);
    setMore(false);
    setMoreFailed(false);
    setLoadingMore(false);
    void (async () => {
      const rows = await read(code, null);
      if (rows === undefined || mine !== ticket.current) return;
      if (rows === null) {
        setFailed(true);
        return;
      }
      setEntries(rows.slice(0, PAGE));
      setMore(rows.length > PAGE);
    })();
  }, [code, read, reloadKey]);

  async function older() {
    const last = entries?.at(-1);
    if (last === undefined || loadingMore) return;
    const mine = ticket.current;
    setLoadingMore(true);
    setMoreFailed(false);
    const rows = await read(code, last.version);
    if (rows === undefined || mine !== ticket.current) return;
    setLoadingMore(false);
    if (rows === null) {
      setMoreFailed(true);
      return;
    }
    setEntries((current) => [...(current ?? []), ...rows.slice(0, PAGE)]);
    setMore(rows.length > PAGE);
  }

  const items = (entries ?? []).map((entry): SettingsHistoryItem => ({
    id: `${entry.code}-${entry.version}`,
    title: t('version', { version: entry.version }),
    badges: entry.current ? <Badge tone="info">{t('current')}</Badge> : undefined,
    who: entry.changedBy ?? t('unknown'),
    when: relativeTime(entry.changedAt, locale),
    dateTime: entry.changedAt,
    what:
      entry.note === null
        ? t('summary', { setting: labelOf(entry.code) })
        : t('summary-note', { setting: labelOf(entry.code), note: entry.note }),
    changes: [
      {
        label: labelOf(entry.code),
        before: valueOf(entry.code, entry.previousValue),
        after: valueOf(entry.code, entry.value),
      },
    ],
    actions: actions?.(entry),
  }));

  return (
    <div className="flex flex-col gap-3 py-4">
      <div role="group" aria-label={t('setting')} className="flex flex-wrap gap-2 px-5">
        {codes.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === code}
            onClick={() => setCode(option)}
            className={`min-h-(--mp-size-control) rounded-full border px-3 text-sm focus-visible:outline-2 focus-visible:outline-focus ${
              option === code
                ? 'border-accent bg-selected font-medium text-link'
                : 'border-line bg-surface text-fg hover:bg-muted'
            }`}
          >
            {labelOf(option)}
          </button>
        ))}
      </div>
      {failed ? (
        <div className="px-5">
          <Banner tone="critical">{t('failed')}</Banner>
        </div>
      ) : entries === null ? (
        <p role="status" className="px-5 text-sm text-fg-muted">
          {t('loading')}
        </p>
      ) : entries.length === 0 ? (
        <p className="px-5 text-sm">{t('empty')}</p>
      ) : (
        <>
          <SettingsHistoryList
            key={code}
            items={items}
            labels={{ setting: t('setting'), before: t('before'), after: t('after') }}
          />
          {more ? (
            <div className="flex flex-col items-center gap-2 px-5">
              {moreFailed ? (
                <p role="alert" className="text-sm text-critical-fg">
                  {t('more-failed')}
                </p>
              ) : null}
              <Button variant="secondary" onClick={() => void older()} disabled={loadingMore}>
                {t('load-more')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
