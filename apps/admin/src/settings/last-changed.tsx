'use client';

import {
  absoluteTime,
  humanCode,
  humanField,
  isFieldChange,
  relativeTime,
  settingsChangeRows,
  SettingsHistoryDrawer,
  useSettingsHistory,
  whoKind,
  type ChangeWords,
  type FieldChangeData,
  type LastChangedValue,
  type SettingsHistoryItem,
  type SettingsPageProps,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { useFieldWords, useValueWords } from '../shared/code-words.ts';
import { listText } from '../shared/intl.ts';

/**
 * One row of a settings history as the API answers it: names, field names and, on pages that show
 * them, the fields' plain values before and after (revision history phase 3).
 */
interface ChangeRow extends LastChangedValue {
  readonly id: string;
  readonly fields: readonly string[];
  readonly changes?: readonly FieldChangeData[];
}

interface ChangePage {
  readonly items: readonly ChangeRow[];
  readonly next: string | null;
}

const PAGE = 20;

/**
 * A row's values when the answer carries them well formed; a malformed list is dropped for that
 * row only, which then shows its field names, so one bad row never empties the whole history.
 */
export function changesOf(changes: unknown): readonly FieldChangeData[] | undefined {
  return Array.isArray(changes) && changes.every(isFieldChange) ? changes : undefined;
}

const isValue = (value: unknown): value is LastChangedValue => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Partial<LastChangedValue>;
  return (
    typeof row.at === 'string' &&
    (row.byDisplayName === null || typeof row.byDisplayName === 'string') &&
    (row.byKind === 'member' || row.byKind === 'platform' || row.byKind === 'system')
  );
};

export { humanField };

/**
 * Who made a change, as a history card says it: the display name; Mondapac for the platform and
 * for an automatic change; "Former team member" for a member whose name is gone.
 */
export function useWhoOf(): (value: LastChangedValue) => string {
  const t = useTranslations('settings.history');
  return (value) => {
    const kind = whoKind(value);
    if (kind === 'named') return value.byDisplayName ?? '';
    return kind === 'platform' || value.byKind === 'system' ? t('who-platform') : t('who-unnamed');
  };
}

/** The words of a change's values in this panel. */
export function useChangeWords(overrides: Partial<ChangeWords> = {}): ChangeWords {
  const t = useTranslations('settings.history');
  const locale = useLocale();
  const fieldLabel = useFieldWords();
  const wordOf = useValueWords();
  const value: ChangeWords['value'] = (_field, held) => {
    if (typeof held === 'string') return wordOf(held);
    if (!Array.isArray(held) || held.length === 0) return undefined;
    const items: readonly unknown[] = held;
    return items.every((item) => typeof item === 'string')
      ? listText(
          items.map((item) => wordOf(item) ?? humanCode(item)),
          locale,
        )
      : undefined;
  };
  return {
    locale,
    on: t('on'),
    off: t('off'),
    empty: t('empty-value'),
    changed: t('changed-value'),
    fieldLabel,
    // A page whose values are typed texts (SEO) shows them as typed.
    ...(overrides.humanizeCodes === false ? {} : { value }),
    ...overrides,
  };
}

/**
 * The "Last changed by Sara K. · 2 days ago · View history" line of a settings page and its
 * history drawer (panel settings T3a). `lastChanged` is what the page's read returned (null:
 * never changed, so no line); `historyPath` is the page's history route. The drawer asks the
 * route when it opens, a page at a time. Names come from the API as display names only.
 */
export function useChangeHistory(
  lastChanged: LastChangedValue | null | undefined,
  historyPath: string,
): { readonly line: SettingsPageProps['lastChanged']; readonly drawer: ReactNode } {
  const t = useTranslations('settings');
  const locale = useLocale();

  const load = useCallback(
    async (after: string | null) => {
      const query = new URLSearchParams({ limit: String(PAGE) });
      if (after !== null) query.set('after', after);
      const result = await callApi<ChangePage>('GET', `${historyPath}?${query.toString()}`);
      if (!result.ok) {
        if (result.failure.status === 401) window.location.assign('/session-ended');
        return null;
      }
      const body: unknown = result.body;
      const rows = (body as Partial<ChangePage> | null)?.items;
      const valid =
        Array.isArray(rows) &&
        rows.every(
          (row: unknown) =>
            isValue(row) &&
            typeof (row as { id?: unknown }).id === 'string' &&
            Array.isArray((row as { fields?: unknown }).fields),
        );
      if (!valid) return null;
      const page = body as ChangePage;
      return {
        ...page,
        items: page.items.map((row) => ({ ...row, changes: changesOf(row.changes) })),
      };
    },
    [historyPath],
  );
  const history = useSettingsHistory(load);
  const words = useChangeWords();

  const whoOf = useWhoOf();
  const items: SettingsHistoryItem[] = history.rows.map((row) => ({
    id: row.id,
    who: whoOf(row),
    when: absoluteTime(row.at, locale),
    whenHint: relativeTime(row.at, locale),
    dateTime: row.at,
    what:
      row.fields.length === 0
        ? t('history.saved')
        : t('history.summary', { count: row.fields.length }),
    changes: settingsChangeRows(row.fields, row.changes, words),
  }));

  let line: SettingsPageProps['lastChanged'];
  if (lastChanged !== null && lastChanged !== undefined && isValue(lastChanged)) {
    const when = relativeTime(lastChanged.at, locale);
    const kind = whoKind(lastChanged);
    const text =
      kind === 'named'
        ? t('last-changed.named', { name: lastChanged.byDisplayName ?? '', when })
        : kind === 'platform'
          ? t('last-changed.platform', { when })
          : t('last-changed.unnamed', { when });
    line = {
      text,
      dateTime: lastChanged.at,
      historyLabel: t('last-changed.view-history'),
      onHistory: history.show,
      historyOpen: history.open,
    };
  }

  const drawer = (
    <SettingsHistoryDrawer
      open={history.open}
      onClose={history.close}
      onLoadMore={() => void history.more()}
      onRetry={() => void history.retry()}
      state={
        history.phase === 'loading'
          ? { kind: 'loading' }
          : history.phase === 'error'
            ? { kind: 'error' }
            : {
                kind: 'ready',
                items,
                hasMore: history.hasMore,
                loadingMore: history.loadingMore,
                moreFailed: history.moreFailed,
              }
      }
      labels={{
        title: t('history.title'),
        close: t('history.close'),
        loading: t('history.loading'),
        emptyTitle: t('history.empty-title'),
        emptyBody: t('history.empty-body'),
        error: t('history.error'),
        retry: t('history.retry'),
        loadMore: t('history.load-more'),
        moreFailed: t('history.more-failed'),
        setting: t('history.setting'),
        before: t('history.before'),
        after: t('history.after'),
      }}
    />
  );
  return { line, drawer };
}

/**
 * "Sara K. saved these settings 1 minute ago": the title of a "someone saved first" banner from
 * the `lastChanged` of the settings read again after the conflict. Null where no one can be
 * named (a former member, the system, a read that did not carry it): the page keeps its generic
 * title.
 */
export function useWinnerTitle(): (
  winner: LastChangedValue | null | undefined,
  subject?: 'settings' | 'store-profile',
) => string | null {
  const t = useTranslations('settings.conflict');
  const locale = useLocale();
  return (winner, subject = 'settings') => {
    if (winner === null || winner === undefined || !isValue(winner)) return null;
    const when = relativeTime(winner.at, locale);
    const what = t(`subject-${subject}`);
    const kind = whoKind(winner);
    if (kind === 'named') {
      return t('saved-by-named', { name: winner.byDisplayName ?? '', subject: what, when });
    }
    return kind === 'platform' ? t('saved-by-platform', { subject: what, when }) : null;
  };
}
