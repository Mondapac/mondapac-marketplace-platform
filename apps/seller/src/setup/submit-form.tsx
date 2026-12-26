'use client';

import { Banner, Button, Card, CheckboxRow, Dialog, LoadError } from '@mondapac/ui';
import { formatDate, isolate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { expectNextHeading } from './heading-focus.tsx';
import { SellerTermsBody } from './seller-terms-text.tsx';
import { SETUP_ROOT } from './steps.ts';
import { messageKeyOf, REFRESH_CODES } from './submit-errors.ts';
import type { SubmitDocuments } from './types.ts';

const TICKS = ['sellerTerms', 'licenceStatement', 'detailsStatement'] as const;
type Tick = (typeof TICKS)[number];

/** The version each box was ticked for; a box is ticked only for the version on show now. */
type Ticked = Readonly<Record<Tick, number | null>>;
const NOTHING: Ticked = { sellerTerms: null, licenceStatement: null, detailsStatement: null };

/**
 * What the seller agrees to and the one submit action of S6 (VER-11). Any refusal leaves the page
 * where it is, with the reason. A box belongs to a version: when a newer text comes, its box is
 * empty again.
 */
export function SubmitForm({
  csrfToken,
  documents,
  again,
  timeZone,
}: {
  readonly csrfToken: string;
  /** Null: the texts cannot be shown now, so nothing can be sent. */
  readonly documents: SubmitDocuments | null;
  readonly again: boolean;
  /** The seller's own zone, for the day the terms were published. */
  readonly timeZone: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  // What the seller agrees to is English in every language (ADR-0068 decision 7), and says so.
  const english = locale.split('-')[0] === 'en';
  const router = useRouter();
  const [ticked, setTicked] = useState<Ticked>(NOTHING);
  const [reading, setReading] = useState(false);
  const [asked, setAsked] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const versionLine = useRef<HTMLParagraphElement>(null);
  const hintId = useId();

  if (documents === null) {
    return (
      <LoadError
        className=""
        message={t('sellers.submit.agree.unavailable')}
        retryLabel={t('load.retry')}
      />
    );
  }
  const shown = documents;
  const isTicked = (tick: Tick) => ticked[tick] === shown[tick].versionNo;
  const labels: Readonly<Record<Tick, string>> = {
    sellerTerms: t('sellers.submit.agree.terms'),
    // The API's own words, in English on every page: the version it records stands for exactly them.
    licenceStatement: isolate(shown.licenceStatement.text, locale),
    detailsStatement: isolate(shown.detailsStatement.text, locale),
  };
  const missing = TICKS.filter((tick) => !isTicked(tick));
  const refused = asked && missing.length > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    if (missing[0] !== undefined) {
      setAsked(true);
      form.current?.querySelector<HTMLInputElement>(`input[name="${missing[0]}"]`)?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi(
      'POST',
      'sellers/my-file/submit',
      Object.fromEntries(TICKS.map((tick) => [tick, shown[tick].versionNo])),
      csrfToken,
    );
    if (result.ok) {
      // Stay busy until the page changes, so a quick second click sends nothing.
      expectNextHeading();
      router.push(SETUP_ROOT);
      router.refresh();
      return;
    }
    busy.current = false;
    setPending(false);
    const { failure } = result;
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (!REFRESH_CODES.has(failure.code)) setProblem(messageKeyOf(failure));
    if (failure.code === 'terms.outdated') {
      setTicked(NOTHING);
      setAsked(false);
    }
    if (
      REFRESH_CODES.has(failure.code) ||
      failure.code === 'file.incomplete' ||
      failure.code === 'slug.taken' ||
      failure.code === 'terms.outdated' ||
      failure.code === 'terms.unavailable'
    ) {
      router.refresh();
    }
  }

  const row = (tick: Tick) => (
    <CheckboxRow
      touch
      name={tick}
      label={labels[tick]}
      checked={isTicked(tick)}
      aria-required
      aria-invalid={asked && !isTicked(tick) ? true : undefined}
      describedBy={asked && !isTicked(tick) ? hintId : undefined}
      onChange={(event) => {
        const versionNo = event.target.checked ? shown[tick].versionNo : null;
        setTicked((before) => ({ ...before, [tick]: versionNo }));
      }}
    />
  );

  return (
    <form ref={form} noValidate onSubmit={(event) => void submit(event)}>
      <Card title={t('sellers.submit.agree.title')}>
        <div className="flex flex-col gap-4">
          {problem === null ? null : <Banner tone="critical">{t(problem)}</Banner>}
          <div className="flex flex-col lg:gap-3">
            <div>
              {row('sellerTerms')}
              <Button
                variant="link"
                className="ms-7 text-sm max-lg:min-h-11"
                onClick={() => setReading(true)}
              >
                {t('sellers.submit.agree.read')}
              </Button>
              {english ? null : (
                <p className="ms-7 text-sm text-fg-muted">
                  {t('sellers.submit.agree.english-only')}
                </p>
              )}
            </div>
            {row('licenceStatement')}
            {row('detailsStatement')}
          </div>
          <div className="flex flex-col gap-2">
            <div>
              <Button type="submit" block loading={pending} aria-describedby={hintId}>
                {t(again ? 'sellers.submit.action.again' : 'sellers.submit.action.submit')}
              </Button>
            </div>
            <p
              id={hintId}
              role="status"
              className={`text-sm ${refused ? 'text-critical-fg' : 'text-fg-muted'}`}
            >
              {refused
                ? t('sellers.submit.agree.missing')
                : missing.length > 0
                  ? t('sellers.submit.agree.all')
                  : null}
            </p>
          </div>
        </div>
      </Card>
      <Dialog
        open={reading}
        size="form"
        initialFocus={versionLine}
        title={t('sellers.submit.agree.terms-title')}
        onClose={() => setReading(false)}
        actions={
          <Button onClick={() => setReading(false)}>{t('sellers.submit.agree.close')}</Button>
        }
      >
        {/* Takes the focus, so a long text opens at its start and not at its first link. */}
        <p ref={versionLine} tabIndex={-1} className="mb-4 text-sm text-fg-muted outline-none">
          {t('sellers.submit.agree.version', {
            version: shown.sellerTerms.versionNo,
            date: formatDate(shown.sellerTerms.publishedAt, locale, timeZone),
          })}
          {english ? null : <> {t('sellers.submit.agree.english-only-terms')}</>}
        </p>
        <SellerTermsBody blocks={shown.sellerTerms.blocks} />
      </Dialog>
    </form>
  );
}
