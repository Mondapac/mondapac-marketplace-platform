'use client';

import {
  absoluteTime,
  Badge,
  Banner,
  Button,
  ChoiceChips,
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
  // "Try again" after a failed first read asks for it once more.
  const [attempt, setAttempt] = useState(0);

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
  }, [code, read, reloadKey, attempt]);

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
    when: absoluteTime(entry.changedAt, locale),
    whenHint: relativeTime(entry.changedAt, locale),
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
      <div className="px-5">
        <ChoiceChips
          label={t('setting')}
          value={code}
          options={codes.map((option) => ({ value: option, label: labelOf(option) }))}
          onChange={setCode}
        />
      </div>
      {failed ? (
        <div className="flex flex-col items-start gap-3 px-5">
          <Banner tone="critical">{t('failed')}</Banner>
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            {t('retry')}
          </Button>
        </div>
      ) : entries === null ? (
        <div role="status" className="px-5">
          <span className="sr-only">{t('loading')}</span>
          <ul aria-hidden="true" className="flex flex-col gap-2">
            {[0, 1, 2].map((row) => (
              <li
                key={row}
                className="flex flex-col gap-2 rounded-md border border-line p-4 motion-safe:animate-pulse"
              >
                <span className="h-3 w-2/5 rounded-sm bg-muted" />
                <span className="h-3 w-3/5 rounded-sm bg-muted" />
              </li>
            ))}
          </ul>
        </div>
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
