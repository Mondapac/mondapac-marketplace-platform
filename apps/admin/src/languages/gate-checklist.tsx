'use client';

import { Badge, Button, saveFile } from '@mondapac/ui';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  legalSignOffFilePath,
  translationsHref,
  type LanguageGate,
  type LegalPage,
  type LegalPageStatus,
} from './types.ts';

type Check = LanguageGate['checks'][number];

const LINK = 'font-medium text-link hover:underline';

/** The name the server made for the file, without any path part. */
function nameOf(disposition: string | null, fallback: string): string {
  const named = /filename="([^"]+)"/.exec(disposition ?? '')?.[1] ?? '';
  const cleaned = named.replace(/[/\\]/g, '').trim();
  return cleaned === '' ? fallback : cleaned;
}

/** Download of one sign-off's approval file through the panel's relay (an audited read). */
function SignOffFile({ language, id, page }: { language: string; id: string; page: LegalPage }) {
  const t = useTranslations('languages.gate');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const download = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch(`/api/${legalSignOffFilePath(language, id)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim();
      if (!response.ok || type !== 'application/pdf') {
        if (response.status === 401) window.location.assign('/session-ended');
        else setFailed(true);
        return;
      }
      const fallback = `legal-sign-off-${language}-${page}.pdf`;
      saveFile(
        new Blob([await response.arrayBuffer()], { type: 'application/pdf' }),
        nameOf(response.headers.get('content-disposition'), fallback),
      );
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button variant="secondary" loading={busy} onClick={() => void download()}>
        {t('download')}
      </Button>
      <span role="status" className="text-sm text-critical-fg">
        {failed ? t('download-failed') : null}
      </span>
    </span>
  );
}

const LEGAL_TONE: Record<LegalPageStatus, 'success' | 'neutral' | 'attention'> = {
  signed: 'success',
  'not-signed': 'neutral',
  'english-missing': 'neutral',
  'english-changed': 'attention',
  'translation-changed': 'attention',
};

/**
 * The "Ready to publish?" table of one language (design 5.2): each of the six checks with its
 * progress, a status label, and the work in its own column. The legal pages are listed under their
 * check, each with its status, its newest sign-off and "Add sign-off". The server asks the same
 * gate again at publish, so this table only explains; it never decides.
 */
export function GateChecklist({
  gate,
  canManage,
  canSignNative,
  onAddSignOff,
  onSignNative,
}: {
  readonly gate: LanguageGate;
  readonly canManage: boolean;
  readonly canSignNative: boolean;
  readonly onAddSignOff: (page: LegalPage) => void;
  readonly onSignNative: () => void;
}) {
  const t = useTranslations('languages');
  const format = useFormatter();
  const number = (value: number) => format.number(value);

  const progressOf = (check: Check): string => {
    const progress = check.progress;
    if (check.id === 'fixed-lists') {
      if (progress === null) return t('gate.lists-unknown');
      return progress.total === 0
        ? t('gate.lists-empty')
        : t('gate.percent', { percent: Math.floor((progress.done / progress.total) * 100) });
    }
    if (progress === null) return '—';
    const left = progress.total - progress.done;
    return left > 0
      ? t('gate.of-left', {
          done: number(progress.done),
          total: number(progress.total),
          left: number(left),
        })
      : t('gate.of', { done: number(progress.done), total: number(progress.total) });
  };

  const actionOf = (check: Check) => {
    switch (check.id) {
      case 'site-text':
      case 'buyer-emails':
        return check.done ? null : (
          <Link href={translationsHref(gate.language)} className={LINK}>
            {t('gate.open-translations')}
          </Link>
        );
      case 'native-review':
        if (gate.nativeReview !== null) {
          return (
            <span className="text-sm text-fg-muted">
              {t(gate.nativeReview.byYou ? 'gate.native-by-you' : 'gate.native-signed', {
                date: format.dateTime(new Date(gate.nativeReview.signedAt), {
                  dateStyle: 'medium',
                }),
              })}
            </span>
          );
        }
        if (check.done)
          return <span className="text-sm text-fg-muted">{t('gate.native-before')}</span>;
        return canSignNative ? (
          <Button variant="secondary" onClick={onSignNative}>
            {t('gate.sign-native')}
          </Button>
        ) : null;
      default:
        return null;
    }
  };

  return (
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
            <th scope="col" className="px-3 py-3 font-medium">
              <span className="sr-only">{t('gate.action')}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line-row max-sm:block">
          {gate.checks.map((check) => (
            <tr key={check.id} className="max-sm:block max-sm:space-y-1 max-sm:p-4">
              <td className="px-3 py-3 align-top text-fg max-sm:block max-sm:p-0">
                {t(`page.checks.${check.id}`)}
                {check.id === 'legal-pages' ? (
                  <ul className="mt-2 space-y-2">
                    {gate.legalPages.map((entry) => (
                      <li key={entry.page} className="flex flex-wrap items-center gap-2">
                        <span className="text-fg">{t(`legal-page.${entry.page}`)}</span>
                        <Badge tone={LEGAL_TONE[entry.status]}>
                          {t(`gate.legal.${entry.status}`)}
                        </Badge>
                        {entry.signOff === null ? null : (
                          <span className="text-fg-muted">
                            {t('gate.signed-by', {
                              name: entry.signOff.lawyerName,
                              date: format.dateTime(
                                new Date(`${entry.signOff.signedOn}T00:00:00Z`),
                                { dateStyle: 'medium', timeZone: 'UTC' },
                              ),
                            })}
                          </span>
                        )}
                        {entry.signOff === null ? null : (
                          <SignOffFile
                            language={gate.language}
                            id={entry.signOff.id}
                            page={entry.page}
                          />
                        )}
                        {canManage &&
                        entry.status !== 'signed' &&
                        entry.status !== 'english-missing' ? (
                          <Button variant="secondary" onClick={() => onAddSignOff(entry.page)}>
                            {t('gate.add-sign-off')}
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </td>
              <td className="px-3 py-3 align-top text-fg-muted max-sm:block max-sm:p-0">
                {progressOf(check)}
              </td>
              <td className="px-3 py-3 align-top max-sm:block max-sm:p-0">
                <Badge tone={check.done ? 'success' : 'neutral'}>
                  {t(check.done ? 'page.done' : 'page.not-done')}
                </Badge>
              </td>
              <td className="px-3 py-3 align-top max-sm:block max-sm:p-0">{actionOf(check)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
