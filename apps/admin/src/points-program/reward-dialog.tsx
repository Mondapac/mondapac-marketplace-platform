'use client';

import { Button, Dialog, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';
import { MoneyField } from '../wallet/money-field.tsx';
import {
  leastPoints,
  readRewardForm,
  rewardFormOf,
  wholeOf,
  type Problems,
  type RewardForm,
} from './program-form.ts';
import { REWARD_KINDS, type PointsProgram, type Reward, type RewardKind } from './types.ts';
import { useProblemText } from './use-problem-text.ts';
import type { ProgramWords } from './words.tsx';

/** One reward of the draft; nothing is published before "Review and publish". */
export function RewardDialog({
  reward,
  found,
  program,
  words,
  onDone,
  onClose,
}: {
  /** Null: a new one. */
  readonly reward: Reward | null;
  /** What the API found wrong with it, by field. */
  readonly found: Problems;
  readonly program: PointsProgram;
  readonly words: ProgramWords;
  readonly onDone: (reward: Reward) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('points-program.reward');
  const { currency, limits, plans } = program;
  const textOf = useProblemText(program);
  const [form, setForm] = useState<RewardForm>(() => rewardFormOf(reward, currency));
  const [problems, setProblems] = useState<Problems>(found);
  const [attempts, setAttempts] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  // Another kind or plan is another reward: buyers' notices compare a reward by its id.
  const published = reward !== null && reward.id !== null;
  const months = wholeOf(form.months, 1, 12) ?? 1;
  const least = leastPoints(form.kind, months, limits);

  useLayoutEffect(() => {
    if (attempts > 0) body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);

  const change = (patch: Partial<RewardForm>, ...fields: string[]) => {
    setForm((now) => ({ ...now, ...patch }));
    setProblems((now) =>
      Object.fromEntries(Object.entries(now).filter(([field]) => !fields.includes(field))),
    );
  };
  /** `also`: what is measured against this field, so its problem may be gone too. */
  const text = (key: Exclude<keyof RewardForm, 'kind'>, field: string, also = field) => ({
    value: form[key],
    error:
      problems[field] === undefined
        ? undefined
        : textOf(field, problems[field], words.count(least)),
    onChange: (event: { target: { value: string } }) =>
      change({ [key]: event.target.value }, field, also),
  });
  const whole = { inputMode: 'numeric', autoComplete: 'off', dir: 'ltr', maxLength: 7 } as const;
  const chosen = plans.find(({ id }) => id === form.planId);

  function done() {
    const read = readRewardForm(form, reward, { currency, limits });
    if (read.ok) {
      onDone(read.reward);
      return;
    }
    setProblems(read.problems);
    setAttempts((count) => count + 1);
  }

  return (
    <Dialog
      open
      size="form"
      title={t(reward === null ? 'title-new' : 'title-edit')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button onClick={done}>{t(reward === null ? 'add' : 'done')}</Button>
        </>
      }
    >
      {/* Not a form: the page's own form is around this dialog, and Enter would review that. */}
      <div
        ref={body}
        className="flex flex-col gap-4"
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
          event.preventDefault();
          done();
        }}
      >
        <Select
          label={t('kind')}
          value={form.kind}
          disabled={published}
          help={published ? t('kind-fixed') : t(`kind-help.${form.kind}`)}
          options={REWARD_KINDS.map((kind) => ({ value: kind, label: t(`kinds.${kind}`) }))}
          onChange={(event) => {
            setForm((now) => ({ ...now, kind: event.target.value as RewardKind }));
            setProblems({});
          }}
        />
        {form.kind === 'COUPON' || form.kind === 'STORE_CREDIT' ? (
          <MoneyField
            label={t('amount', { currency })}
            help={t('amount-help', { most: words.money(limits.maxRewardMinor) })}
            {...text('amount', 'amountMinor', 'minSpendMinor')}
          />
        ) : null}
        {form.kind === 'COUPON' || form.kind === 'FREE_DELIVERY' ? (
          <>
            <MoneyField
              label={t('least', { currency })}
              help={t(form.kind === 'COUPON' ? 'least-coupon' : 'least-help')}
              {...text('minSpend', 'minSpendMinor')}
            />
            <TextField
              label={t('days')}
              help={t('days-help')}
              {...whole}
              {...text('days', 'days')}
            />
          </>
        ) : null}
        {form.kind === 'PLAN' ? (
          <>
            <Select
              label={t('plan')}
              value={form.planId}
              disabled={published}
              placeholder={t('plan-choose')}
              help={published ? t('plan-fixed') : t('plan-help')}
              error={problems.planId === undefined ? undefined : textOf('planId', problems.planId)}
              options={[
                ...plans
                  .filter((plan) => plan.published || plan.id === form.planId)
                  .map(({ id, name, programName }) => ({
                    value: id,
                    label: name,
                    group: programName,
                  })),
                // One that was retired since: it may stay in a published reward.
                ...(form.planId !== '' && chosen === undefined
                  ? [{ value: form.planId, label: words.planName(form.planId) }]
                  : []),
              ]}
              onChange={(event) => change({ planId: event.target.value }, 'planId')}
            />
            <TextField label={t('months')} {...whole} {...text('months', 'months', 'points')} />
            <TextField
              label={t('deliveries')}
              help={t('deliveries-help')}
              {...whole}
              {...text('deliveries', 'freeDeliveriesPerMonth')}
            />
          </>
        ) : null}
        <TextField
          label={t('points')}
          help={least > 1 ? t('points-least', { least: words.count(least) }) : undefined}
          {...whole}
          {...text('points', 'points')}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t('per-month')}
            help={t('times-help')}
            {...whole}
            {...text('perMonth', 'perMonth')}
          />
          <TextField
            label={t('per-year')}
            help={t('times-help')}
            {...whole}
            {...text('perYear', 'perYear')}
          />
        </div>
      </div>
    </Dialog>
  );
}
