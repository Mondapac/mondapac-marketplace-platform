'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, useState } from 'react';
import { useStore } from '../shell/store-context.tsx';
import {
  FOOD_REPORT_REASONS,
  reportFoodMistake,
  type FoodReportReason,
} from './food-report-api.ts';

type Problem = 'pick' | 'signed-out' | 'limit' | 'closed' | 'failed';

/**
 * "Report a mistake" under the Food and nutrition details (diet and allergen plan section 8, DA4):
 * a signed-in buyer says what is wrong with one reason; the details go to the Diet review queue.
 * A guest sees a sign-in link instead. Shown only while the section shows facts (the API refuses
 * a product without any). The answer is the same for a repeat, so a sent report just says thanks.
 */
export function FoodReport({ productId }: { readonly productId: string }) {
  const t = useTranslations('product.food');
  const { customer, sessionReady } = useStore();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<FoodReportReason | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  // Until the session is read, nothing: a signed-in buyer never sees the guest line flash.
  if (!sessionReady) return null;
  if (customer === null) {
    return (
      <p className="fd-report">
        {t('report-ask')} <Link href="/account">{t('report-sign-in')}</Link>
      </p>
    );
  }
  if (done) {
    return (
      <p className="fd-report fd-reported" role="status">
        {t('report-done')}
      </p>
    );
  }

  async function send(): Promise<void> {
    if (reason === null) {
      setProblem('pick');
      return;
    }
    setBusy(true);
    setProblem(null);
    const answer = await reportFoodMistake(productId, reason);
    setBusy(false);
    if (answer.kind === 'ok') {
      setDone(true);
      setOpen(false);
      return;
    }
    if (answer.kind === 'signed-out') setProblem('signed-out');
    else if (answer.kind === 'throttled') setProblem('limit');
    else if (
      answer.kind === 'invalid' &&
      (answer.code === 'catalog.food-data-off' || answer.code === 'catalog.product-not-found')
    ) {
      setProblem('closed');
    } else setProblem('failed');
  }

  if (!open) {
    return (
      <p className="fd-report">
        {t('report-ask')}{' '}
        <button
          type="button"
          className="fd-report-open"
          aria-expanded={false}
          aria-controls={`${id}-form`}
          onClick={() => setOpen(true)}
        >
          {t('report')}
        </button>
      </p>
    );
  }
  return (
    <form
      id={`${id}-form`}
      className="fd-report-form"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <fieldset disabled={busy}>
        <legend>{t('report-why')}</legend>
        {FOOD_REPORT_REASONS.map((code) => (
          <label key={code}>
            <input
              type="radio"
              name={`${id}-reason`}
              value={code}
              checked={reason === code}
              onChange={() => {
                setReason(code);
                setProblem(null);
              }}
            />
            <span>{t(`report-reason.${code}`)}</span>
          </label>
        ))}
        <p className="fd-report-note">{t('report-note')}</p>
        <div className="fd-report-buttons">
          <button type="submit" className="btn">
            {t('report-send')}
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setOpen(false);
              setProblem(null);
            }}
          >
            {t('report-cancel')}
          </button>
        </div>
      </fieldset>
      {problem === null ? null : (
        <p className="fd-report-err" role="alert">
          {t(`report-${problem}`)}
          {problem === 'signed-out' ? (
            <>
              {' '}
              <Link href="/account">{t('report-sign-in')}</Link>
            </>
          ) : null}
        </p>
      )}
    </form>
  );
}
