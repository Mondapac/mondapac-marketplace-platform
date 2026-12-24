'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../shell/store-context.tsx';
import {
  FOOD_REPORT_REASONS,
  reportFoodMistake,
  type FoodReportReason,
} from './food-report-api.ts';

type Problem = 'pick' | 'signed-out' | 'limit' | 'closed' | 'failed';

/** Where focus goes after the form opens, closes or is sent (the focused control has unmounted). */
type FocusTarget = 'form' | 'opener' | 'status' | null;

/**
 * "Report a mistake" under the Food and nutrition details (diet and allergen plan section 8, DA4):
 * a signed-in buyer says what is wrong with one reason; the details go to the Diet review queue.
 * A guest sees a sign-in link instead. `available` is false while the Offer on show has nothing to
 * report: the control draws nothing then but keeps its state, so a sent report stays thanked when
 * the buyer switches Offers. The answer is the same for a repeat, so a sent report just says thanks.
 */
export function FoodReport({
  productId,
  available,
}: {
  readonly productId: string;
  readonly available: boolean;
}) {
  const t = useTranslations('product.food');
  const { customer, sessionReady } = useStore();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<FoodReportReason | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [focus, setFocus] = useState<FocusTarget>(null);
  const sending = useRef(false);
  const mounted = useRef(true);
  const legend = useRef<HTMLLegendElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (focus === null) return;
    const target = { form: legend, opener, status }[focus].current;
    target?.focus();
    setFocus(null);
  }, [focus]);

  // Until the session is read, nothing: a signed-in buyer never sees the guest line flash.
  if (!available || !sessionReady) return null;
  if (customer === null) {
    return (
      <p className="fd-report">
        {t('report-ask')} <Link href="/account">{t('report-sign-in')}</Link>
      </p>
    );
  }

  async function send(): Promise<void> {
    // One report at a time, whatever the browser does with a second press or Enter.
    if (sending.current) return;
    if (reason === null) {
      setProblem('pick');
      return;
    }
    sending.current = true;
    setBusy(true);
    setProblem(null);
    const answer = await reportFoodMistake(productId, reason);
    sending.current = false;
    if (!mounted.current) return;
    setBusy(false);
    if (answer.kind === 'ok') {
      setDone(true);
      setOpen(false);
      setFocus('status');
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

  const errorId = `${id}-error`;
  return (
    <div className="fd-report-wrap">
      {/* Always in the page, so the thanks is announced when it is filled in. */}
      <p ref={status} className="fd-report fd-reported" role="status" tabIndex={-1}>
        {done ? t('report-done') : null}
      </p>
      {done ? null : open ? (
        <form
          id={`${id}-form`}
          className="fd-report-form"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <fieldset
            aria-describedby={problem === null ? undefined : errorId}
            aria-invalid={problem === 'pick' ? true : undefined}
          >
            <legend ref={legend} tabIndex={-1}>
              {t('report-why')}
            </legend>
            {FOOD_REPORT_REASONS.map((code) => (
              <label key={code}>
                <input
                  type="radio"
                  name={`${id}-reason`}
                  value={code}
                  checked={reason === code}
                  disabled={busy}
                  onChange={() => {
                    setReason(code);
                    setProblem(null);
                  }}
                />
                <span>{t(`report-reason.${code}`)}</span>
              </label>
            ))}
            <p className="fd-report-note">{t('report-note')}</p>
            {problem === null ? null : (
              <p id={errorId} className="fd-report-err" role="alert">
                {t(`report-${problem}`)}
                {problem === 'signed-out' ? (
                  <>
                    {' '}
                    <Link href="/account">{t('report-sign-in')}</Link>
                  </>
                ) : null}
              </p>
            )}
            <div className="fd-report-buttons">
              {/* aria-disabled, not disabled: the focused button keeps focus while it sends. */}
              <button type="submit" className="btn" aria-disabled={busy}>
                {busy ? t('report-sending') : t('report-send')}
              </button>
              <button
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={() => {
                  setOpen(false);
                  setProblem(null);
                  setFocus('opener');
                }}
              >
                {t('report-cancel')}
              </button>
            </div>
          </fieldset>
        </form>
      ) : (
        <p className="fd-report">
          {t('report-ask')}{' '}
          <button
            ref={opener}
            type="button"
            className="fd-report-open"
            onClick={() => {
              setOpen(true);
              setFocus('form');
            }}
          >
            {t('report')}
          </button>
        </p>
      )}
    </div>
  );
}
