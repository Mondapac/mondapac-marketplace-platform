'use client';

import { Card, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { MoneyField } from '../wallet/money-field.tsx';
import { decimalsOf, exampleAmount } from '../wallet/money.ts';
import { amountOrZero, tryOrder } from './program-form.ts';
import type { PlanColumn, ProgramDraft } from './types.ts';
import type { ProgramWords } from './words.tsx';

/** The points of one order with the rates in the form, before anything is published. */
export function TryOrder({
  draft,
  plans,
  currency,
  words,
}: {
  /** Null while the form has mistakes. */
  readonly draft: ProgramDraft | null;
  readonly plans: readonly PlanColumn[];
  readonly currency: string;
  readonly words: ProgramWords;
}) {
  const t = useTranslations('points-program.try');
  const [amount, setAmount] = useState(() => exampleAmount(currency));
  const [plan, setPlan] = useState('');
  const minor = amountOrZero(amount, currency);
  const answer =
    draft === null || minor === null
      ? null
      : tryOrder(draft, minor, plan === '' ? null : plan, decimalsOf(currency) ?? 2);
  return (
    <Card title={t('title')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <MoneyField
          label={t('amount', { currency })}
          help={t('amount-help')}
          value={amount}
          error={
            minor === null ? t('amount-wrong', { example: exampleAmount(currency) }) : undefined
          }
          onChange={(event) => setAmount(event.target.value)}
        />
        <Select
          label={t('plan')}
          value={plan}
          options={[
            { value: '', label: words.planName(null) },
            ...plans.map(({ id, name, programName }) => ({
              value: id,
              label: name,
              group: programName,
            })),
          ]}
          onChange={(event) => setPlan(event.target.value)}
        />
      </div>
      <p role="status" className="font-medium">
        {answer === null
          ? t('none')
          : answer.worthMinor === null
            ? t('points', { points: words.count(answer.points) })
            : t('points-worth', {
                points: words.count(answer.points),
                worth: words.money(answer.worthMinor),
              })}
      </p>
    </Card>
  );
}
