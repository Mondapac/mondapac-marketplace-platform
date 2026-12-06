'use client';

import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { rateSellerOrder, REASONS, type ArrivalReason } from './reviews-api.ts';
import { errorKeyOf } from './review-form.tsx';
import { StarInput } from './stars.tsx';

export type YesNo = 'yes' | 'no' | '';

function YesNoField({
  legend,
  value,
  onChange,
  error,
}: {
  readonly legend: string;
  readonly value: YesNo;
  readonly onChange: (value: YesNo) => void;
  readonly error: boolean;
}) {
  const t = useTranslations('reviews.seller-form');
  const name = useId();
  return (
    <fieldset className={error ? 'rv-pick bad' : 'rv-pick'}>
      <legend>{legend}</legend>
      <div className="rv-yn">
        {(['yes', 'no'] as const).map((answer) => (
          <label key={answer}>
            <input
              type="radio"
              name={name}
              value={answer}
              checked={value === answer}
              onChange={() => onChange(answer)}
            />
            <span>{t(answer)}</span>
          </label>
        ))}
      </div>
      {error ? (
        <small className="err" role="alert">
          {t('answer-required')}
        </small>
      ) : null}
    </fieldset>
  );
}

/** The answers of a seller rating while the buyer fills them in. */
export interface SellerAnswers {
  readonly satisfaction: number;
  readonly asDescribed: YesNo;
  readonly arrivedOk: YesNo;
  readonly reason: ArrivalReason | '';
}
export const NO_SELLER_ANSWERS: SellerAnswers = {
  satisfaction: 0,
  asDescribed: '',
  arrivedOk: '',
  reason: '',
};

/** Every question is answered (the reason is optional). */
export const sellerAnswersComplete = (answers: SellerAnswers): boolean =>
  answers.satisfaction >= 1 && answers.asDescribed !== '' && answers.arrivedOk !== '';

/** Sends a complete set of answers as the rating of one seller order. */
export const sendSellerAnswers = (sellerOrderId: string, answers: SellerAnswers) =>
  rateSellerOrder(sellerOrderId, {
    satisfaction: answers.satisfaction,
    asDescribed: answers.asDescribed === 'yes',
    arrivedOk: answers.arrivedOk === 'yes',
    reasonCode: answers.reason === '' ? null : answers.reason,
  });

/**
 * The questions of a seller rating: satisfaction (1 to 5), "was it as described?", "did it arrive
 * in good shape?" and, when it did not, an optional reason only the seller and the platform see.
 * Timeliness is never asked: it comes from the delivery record.
 */
export function SellerRatingFields({
  value,
  onChange,
  missing,
}: {
  readonly value: SellerAnswers;
  readonly onChange: (value: SellerAnswers) => void;
  /** Show "answer this" on each question left open. */
  readonly missing: boolean;
}) {
  const t = useTranslations('reviews.seller-form');
  const id = useId();
  const set = (change: Partial<SellerAnswers>) => onChange({ ...value, ...change });
  return (
    <>
      <StarInput
        legend={t('satisfaction')}
        value={value.satisfaction}
        onChange={(satisfaction) => set({ satisfaction })}
        optionLabel={(stars) => t('stars-option', { stars })}
        error={missing && value.satisfaction < 1 ? t('answer-required') : undefined}
      />
      <YesNoField
        legend={t('as-described')}
        value={value.asDescribed}
        onChange={(asDescribed) => set({ asDescribed })}
        error={missing && value.asDescribed === ''}
      />
      <YesNoField
        legend={t('arrived-ok')}
        value={value.arrivedOk}
        onChange={(arrivedOk) => set({ arrivedOk })}
        error={missing && value.arrivedOk === ''}
      />
      {value.arrivedOk === 'no' ? (
        <div className="ac-fld">
          <label htmlFor={`${id}-reason`}>{t('reason')}</label>
          <select
            id={`${id}-reason`}
            className="rv-select"
            value={value.reason}
            onChange={(event) => set({ reason: event.target.value as ArrivalReason | '' })}
          >
            <option value="">{t('reason-none')}</option>
            {REASONS.map((code) => (
              <option key={code} value={code}>
                {t(`reasons.${code}`)}
              </option>
            ))}
          </select>
          <small>{t('reason-hint')}</small>
        </div>
      ) : null}
    </>
  );
}

/** The seller rating of one delivered seller order, on its own (a one-question form). */
export function SellerRatingForm({
  sellerOrderId,
  sellerName,
  onSaved,
  onCancel,
}: {
  readonly sellerOrderId: string;
  readonly sellerName: string;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslations('reviews.seller-form');
  const te = useTranslations('reviews.errors');
  const [answers, setAnswers] = useState<SellerAnswers>(NO_SELLER_ANSWERS);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    if (!sellerAnswersComplete(answers)) {
      setMissing(true);
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await sendSellerAnswers(sellerOrderId, answers);
    setBusy(false);
    const key = errorKeyOf(result);
    if (key !== null) {
      setProblem(key);
      return;
    }
    setDone(true);
    onSaved();
  }

  if (done) {
    return (
      <p className="ac-note" role="status">
        {t('done')}
      </p>
    );
  }
  return (
    <form className="rv-form" onSubmit={(event) => void save(event)} noValidate>
      <h3>{t('title', { seller: sellerName })}</h3>
      <SellerRatingFields value={answers} onChange={setAnswers} missing={missing} />
      {problem === null ? null : (
        <p className="rv-err" role="alert">
          {te(problem)}
        </p>
      )}
      <div className="ac-acts">
        <button className="btn" type="submit" aria-disabled={busy || undefined}>
          {busy ? t('saving') : t('submit')}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          {t('cancel')}
        </button>
      </div>
    </form>
  );
}
