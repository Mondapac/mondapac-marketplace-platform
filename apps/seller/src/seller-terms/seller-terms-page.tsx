'use client';

import { Banner, Button, Card, CheckboxRow, SettingsPage } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { SellerTermsBody } from '../setup/seller-terms-text.tsx';
import type { SellerTermsText } from '../setup/seller-terms.ts';
import { TermsNoticeBanner } from './terms-notice-banner.tsx';
import { TERMS_ACCEPT_PATH, type TermsAsked } from './types.ts';

/** The refusals with words of their own; any other failure asks to try again. */
const PROBLEMS: Readonly<Record<string, string>> = {
  'terms.outdated': 'problem.outdated',
  'terms.unavailable': 'problem.unavailable',
  'request.csrf': 'problem.csrf',
};

/**
 * Settings › Seller terms: the published text, and the owner's acceptance while one is asked. The tick
 * belongs to the version on show: when a newer text comes, the box is empty again.
 */
export function SellerTermsPage({
  terms,
  asked,
  now,
  csrfToken,
}: {
  readonly terms: SellerTermsText;
  /** Null: nothing to accept. */
  readonly asked: TermsAsked | null;
  readonly now: number;
  readonly csrfToken: string;
}) {
  const t = useTranslations('seller-terms');
  const locale = useLocale();
  const english = locale.split('-')[0] === 'en';
  const router = useRouter();
  const [ticked, setTicked] = useState<number | null>(null);
  const [tried, setTried] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<number | null>(null);
  const busy = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const hintId = useId();
  const isTicked = ticked === terms.versionNo;
  const missing = tried && !isTicked;
  const done = accepted === terms.versionNo;

  async function accept(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    if (!isTicked) {
      setTried(true);
      form.current?.querySelector<HTMLInputElement>('input[name="sellerTerms"]')?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    setProblem(null);
    const { versionNo } = terms;
    const result = await callApi('POST', TERMS_ACCEPT_PATH, { versionNo }, csrfToken);
    busy.current = false;
    setPending(false);
    if (result.ok) {
      setAccepted(versionNo);
      router.refresh();
      return;
    }
    const { failure } = result;
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(PROBLEMS[failure.code] ?? 'problem.other');
    if (failure.code === 'terms.outdated') {
      setTicked(null);
      setTried(false);
      router.refresh();
    }
  }

  return (
    <SettingsPage title={t('title')}>
      <div className="flex flex-col gap-6">
        {done ? (
          <Banner tone="success" title={t('accepted', { version: terms.versionNo })}>
            {null}
          </Banner>
        ) : asked === null ? (
          <p className="m-0 text-fg-muted">{t('nothing')}</p>
        ) : (
          <TermsNoticeBanner asked={asked} isOwner now={now} onTermsPage />
        )}
        <Card title={t('version', { version: terms.versionNo })}>
          <div className="flex flex-col gap-4">
            {english ? null : <p className="m-0 text-sm text-fg-muted">{t('english-only')}</p>}
            <div lang="en" className="max-w-prose">
              <SellerTermsBody blocks={terms.blocks} />
            </div>
          </div>
        </Card>
        {asked === null || done ? null : (
          <form ref={form} noValidate onSubmit={(event) => void accept(event)}>
            <Card title={t('accept.title')}>
              <div className="flex flex-col gap-4">
                {problem === null ? null : <Banner tone="critical">{t(problem)}</Banner>}
                <CheckboxRow
                  touch
                  name="sellerTerms"
                  label={t('accept.tick', { version: terms.versionNo })}
                  checked={isTicked}
                  aria-required
                  aria-invalid={missing ? true : undefined}
                  describedBy={missing ? hintId : undefined}
                  onChange={(event) => setTicked(event.target.checked ? terms.versionNo : null)}
                />
                <div className="flex flex-col items-start gap-2">
                  <Button type="submit" loading={pending}>
                    {t('accept.action')}
                  </Button>
                  <p id={hintId} role="status" className="m-0 text-sm text-critical-fg">
                    {missing ? t('accept.missing') : null}
                  </p>
                </div>
              </div>
            </Card>
          </form>
        )}
      </div>
    </SettingsPage>
  );
}
