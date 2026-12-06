'use client';

import {
  Badge,
  Banner,
  Button,
  ConfirmAction,
  Menu,
  SettingsPage,
  SettingsSection,
  toast,
} from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { languageProblemOf } from './errors.ts';
import { HistoryList } from './history-list.tsx';
import { LanguageStateBadge } from './state-badge.tsx';
import {
  canPreview,
  GATE_CHECKS,
  LANGUAGES_HREF,
  PREVIEW_PATH,
  type StartedPreview,
  languagePath,
  languageTitle,
  type LanguageChange,
  type LanguageHistoryEntry,
  type MarketLanguage,
} from './types.ts';

/** Settings › Languages › one language: its state, the publish checklist and its history. */
export function LanguagePanel({
  initial,
  history,
  csrfToken,
  canManage,
}: {
  readonly initial: MarketLanguage;
  readonly history: readonly LanguageHistoryEntry[];
  readonly csrfToken: string;
  readonly canManage: boolean;
}) {
  const t = useTranslations('languages');
  const errors = useTranslations('languages.error');
  const router = useRouter();
  const [language] = useState(initial);
  const [removing, setRemoving] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const title = languageTitle(language);
  // Every check reads "Not done" until the translation store and the full gate arrive (phases 5, 10).
  const checksLeft = language.isDefault ? 0 : GATE_CHECKS.length;
  const canRemove = canManage && language.state === 'draft' && !language.everPublished;

  /**
   * "Preview on site" (ADR-0057 decision 10; design 5.4): the API answers a one-time buyer-site
   * address. The tab is opened at once, inside the click, so no pop-up blocker stops it, and is sent
   * to the address when it arrives; it is closed again if the API refuses. The new tab gets no
   * opener, and the address is never kept on this page.
   */
  async function preview() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const tab = window.open('', '_blank');
    if (tab !== null) tab.opener = null;
    try {
      const result = await callApi<StartedPreview>(
        'POST',
        PREVIEW_PATH,
        { language: language.code },
        csrfToken,
      );
      if (result.ok && /^https?:\/\//u.test(result.body.url)) {
        if (tab === null) window.open(result.body.url, '_blank', 'noopener,noreferrer');
        else tab.location.replace(result.body.url);
        return;
      }
      tab?.close();
      if (!result.ok && result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setProblem(errors(result.ok ? 'unknown' : languageProblemOf(result.failure)));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  async function remove() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const result = await callApi<LanguageChange>(
        'POST',
        `${languagePath(language.code)}/remove`,
        { expectedVersion: language.version },
        csrfToken,
      );
      if (result.ok) {
        toast.success(t('remove.done'));
        router.push(LANGUAGES_HREF);
        return;
      }
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setProblem(errors(languageProblemOf(result.failure)));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <SettingsPage
      title={title}
      statusBadge={<LanguageStateBadge state={language.state} />}
      actions={
        language.isDefault ? null : (
          <>
            {canPreview(language) ? (
              <Button variant="secondary" disabled={pending} onClick={() => void preview()}>
                {t('page.preview')}
              </Button>
            ) : null}
            <Button softDisabled aria-describedby="language-checks-left" onClick={() => undefined}>
              {t('page.publish')}
            </Button>
            {canRemove ? (
              <Menu
                label={t('page.more')}
                items={[
                  {
                    id: 'remove',
                    label: t('remove.item'),
                    tone: 'critical',
                    onSelect: () => setRemoving(true),
                  },
                ]}
              />
            ) : null}
          </>
        )
      }
    >
      {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      {language.isDefault ? (
        <SettingsSection title={t('page.default-title')}>
          <p className="p-5 text-sm text-fg-secondary">{t('page.default-body')}</p>
        </SettingsSection>
      ) : (
        <SettingsSection title={t('page.ready')}>
          <div className="p-5">
            <p id="language-checks-left" className="mb-3 text-sm text-fg-secondary">
              {t('page.checks-left', { count: checksLeft })}
            </p>
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-start text-sm max-sm:block">
                <caption className="sr-only">{t('page.ready')}</caption>
                <thead className="bg-muted text-fg-muted max-sm:hidden">
                  <tr>
                    <th scope="col" className="px-3 py-3 font-medium">
                      {t('page.check')}
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium">
                      {t('page.progress')}
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium">
                      {t('page.status')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-row max-sm:block">
                  {GATE_CHECKS.map((check) => (
                    <tr key={check} className="max-sm:block max-sm:space-y-1 max-sm:p-4">
                      <td className="px-3 py-3 text-fg max-sm:block max-sm:p-0">
                        {t(`page.checks.${check}`)}
                      </td>
                      <td className="px-3 py-3 text-fg-muted max-sm:block max-sm:p-0">—</td>
                      <td className="px-3 py-3 max-sm:block max-sm:p-0">
                        <Badge tone="neutral">{t('page.not-done')}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </SettingsSection>
      )}
      <SettingsSection title={t('history.title')}>
        <div className="p-5">
          <HistoryList entries={history} names={{}} showLanguage={false} />
        </div>
      </SettingsSection>
      <ConfirmAction
        open={removing}
        level={2}
        title={t('remove.title', { name: language.englishName ?? language.code })}
        body={t('remove.body')}
        rowName={language.code}
        confirmLabel={t('remove.confirm')}
        cancelLabel={t('remove.cancel')}
        pending={pending}
        error={problem}
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(false)}
      />
    </SettingsPage>
  );
}
