'use client';

import { absoluteTime, relativeTime } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { LanguageHistoryEntry } from './types.ts';

/** Changes of the Market's languages, newest first: when, which language, from and to, the reason. */
export function HistoryList({
  entries,
  names,
  showLanguage,
}: {
  readonly entries: readonly LanguageHistoryEntry[];
  /** The English name of each language code. */
  readonly names: Readonly<Record<string, string>>;
  readonly showLanguage: boolean;
}) {
  const t = useTranslations('languages.history');
  const state = useTranslations('languages.state');
  const locale = useLocale();
  if (entries.length === 0) return <p className="text-sm text-fg-muted">{t('empty')}</p>;
  return (
    <ul className="flex flex-col divide-y divide-line-row text-sm">
      {entries.map((entry) => (
        <li key={entry.id} className="flex flex-col gap-0.5 py-2">
          <div className="font-medium text-fg">
            {showLanguage ? `${names[entry.language] ?? entry.language}: ` : ''}
            {entry.fromState === null
              ? t('added')
              : t('moved', {
                  from: state(entry.fromState),
                  to: entry.toState === 'removed' ? t('removed') : state(entry.toState),
                })}
          </div>
          {entry.reason === null ? null : (
            <div className="text-fg-secondary" dir="auto">
              {t('reason', { reason: entry.reason })}
            </div>
          )}
          <time
            // Rendered on the server and again in the browser: the text uses a fixed clock so both agree;
            // "how long ago" depends on the moment it is worked out, so the hint may differ.
            suppressHydrationWarning
            className="whitespace-nowrap text-fg-muted"
            dateTime={entry.changedAt}
            title={relativeTime(entry.changedAt, locale)}
          >
            {`${absoluteTime(entry.changedAt, locale, 'UTC')} UTC`}
          </time>
        </li>
      ))}
    </ul>
  );
}
