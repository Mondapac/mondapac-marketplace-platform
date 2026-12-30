'use client';

import { Badge, Button, saveFile } from '@mondapac/ui';
import { formatDate, formatNumber } from '@mondapac/ui/format';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useInstant } from '../shared/panel-zone.tsx';
import {
  legalSignOffFilePath,
  translationsHref,
  type LanguageGate,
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
function SignOffFile({ id }: { id: string }) {
  const t = useTranslations('languages.gate');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const download = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch(`/api/${legalSignOffFilePath(id)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim();
      if (!response.ok || type !== 'application/pdf') {
        if (response.status === 401) window.location.assign('/session-ended');
        else setFailed(true);
        return;
      }
      saveFile(
        new Blob([await response.arrayBuffer()], { type: 'application/pdf' }),
        nameOf(response.headers.get('content-disposition'), 'legal-pages-sign-off.pdf'),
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
  unavailable: 'attention',
};

/**
 * The "Ready to publish?" table of one language (design 5.2): each of the six checks with its
 * progress, a status label, and the work in its own column. The legal pages are listed under their
 * check, each with its status, then the lawyer's one sign-off of them, which counts for every
 * language. The server asks the same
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
  /** `legalVersion`: the English the admin sees now, which the sign-off is for. */
  readonly onAddSignOff: (legalVersion: string) => void;
  readonly onSignNative: () => void;
}) {
  const t = useTranslations('languages');
  const locale = useLocale();
  // In the admin's zone on the server and in the browser alike.
  const instant = useInstant();
  const number = (value: number) => formatNumber(value, locale);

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
      case 'legal-pages': {
        const version = gate.legalVersion;
        if (check.done || !canManage || check.progress === null) return null;
        return version === null ? (
          <span className="text-sm text-fg-muted">{t('gate.legal-publish-first')}</span>
        ) : (
          <Button variant="secondary" onClick={() => onAddSignOff(version)}>
            {t('gate.add-sign-off')}
          </Button>
        );
      }
      case 'native-review':
        if (gate.nativeReview !== null) {
          return (
            <span className="text-sm text-fg-muted">
              {t(gate.nativeReview.byYou ? 'gate.native-by-you' : 'gate.native-signed', {
                date: instant(gate.nativeReview.signedAt),
              })}
            </span>
          );
        }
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
                        {entry.versionNo === null || entry.publishedAt === null ? null : (
                          <span className="text-fg-muted">
                            {t('gate.legal-version', {
                              version: String(entry.versionNo),
                              date: instant(entry.publishedAt),
                            })}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {check.id === 'legal-pages' && gate.legalSignOff !== null ? (
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-fg-muted">
                    {t('gate.signed-by', {
                      name: gate.legalSignOff.lawyerName,
                      date: formatDate(`${gate.legalSignOff.signedOn}T00:00:00Z`, locale, 'UTC'),
                    })}
                    <SignOffFile id={gate.legalSignOff.id} />
                  </p>
                ) : null}
              </td>
              <td className="px-3 py-3 align-top text-fg-muted max-sm:block max-sm:p-0">
                {progressOf(check)}
              </td>
              <td className="px-3 py-3 align-top max-sm:block max-sm:p-0">
                {check.id === 'native-review' && !check.done ? (
                  <Badge tone="attention">{t('gate.native-missing')}</Badge>
                ) : (
                  <Badge tone={check.done ? 'success' : 'neutral'}>
                    {t(check.done ? 'page.done' : 'page.not-done')}
                  </Badge>
                )}
              </td>
              <td className="px-3 py-3 align-top max-sm:block max-sm:p-0">{actionOf(check)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
