'use client';

import { Badge, Banner, Button, DataList, TextField } from '@mondapac/ui';
import { ltr } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { decimalsOf } from '../../wallet/money.ts';
import { useBuilderCalls } from './builder-calls.ts';
import { unitsOf } from './draft-form.ts';
import type { Audience, EstimateAnswer, EstimateAssumptions, PlanEstimate } from './types.ts';
import type { PieceText } from './use-piece-text.ts';

const FIELDS = [
  'members',
  'ordersPerMonth',
  'averageOrderMinor',
  'deliveryCostMinor',
  'commissionBps',
] as const satisfies readonly (keyof EstimateAssumptions)[];
type Field = (typeof FIELDS)[number];

/** The API's bounds (`plan-estimate.ts`). */
const MOST: Readonly<Record<Field, number>> = {
  members: 1_000_000,
  ordersPerMonth: 1_000_000,
  averageOrderMinor: 100_000_000,
  deliveryCostMinor: 1_000_000,
  commissionBps: 10_000,
};

/**
 * What the saved draft and the live version would bring in a month, from numbers the admin assumes.
 * It stores nothing and never stops a publish.
 */
export function EstimateCard({
  planId,
  audience,
  currency,
  text,
  dirty,
  csrfToken,
}: {
  readonly planId: string;
  readonly audience: Audience;
  readonly currency: string;
  readonly text: PieceText;
  /** The draft has changes that are not saved, so they would not be in the answer. */
  readonly dirty: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('memberships.builder');
  const locale = useLocale();
  const e = useTranslations('memberships.builder.estimate');
  const te = useTranslations('memberships.error');
  const titleId = useId();
  const calls = useBuilderCalls(csrfToken);
  const [form, setForm] = useState<Readonly<Record<Field, string>>>({
    members: '',
    ordersPerMonth: '',
    averageOrderMinor: '',
    deliveryCostMinor: '',
    commissionBps: '',
  });
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [answer, setAnswer] = useState<EstimateAnswer | null>(null);

  const read = (field: Field): number | null => {
    const decimals =
      field === 'members' || field === 'ordersPerMonth'
        ? 0
        : field === 'commissionBps'
          ? 2
          : (decimalsOf(currency) ?? 0);
    const units = unitsOf(form[field], decimals);
    return units === null || units > MOST[field] ? null : units;
  };

  async function estimate(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    setProblem(null);
    const values = FIELDS.map((field) => [field, read(field)] as const);
    if (values.some(([, value]) => value === null)) return;
    const outcome = await calls.estimate(
      planId,
      Object.fromEntries(values) as unknown as EstimateAssumptions,
    );
    if (outcome.kind === 'ok') setAnswer(outcome.body);
    else if (outcome.kind === 'refused') setProblem(outcome.problem);
  }

  const cost = (minor: number) =>
    minor === 0 ? text.money(0) : ltr(`-${text.money(minor)}`, locale);
  const signed = (minor: number) => (minor < 0 ? cost(-minor) : text.money(minor));
  const result = (title: string, value: PlanEstimate) => (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="m-0 text-sm font-medium text-fg">{title}</h3>
      <DataList
        variant="totals"
        missing="-"
        rows={[
          { label: e('commission'), value: text.money(value.commissionMinor) },
          { label: e('delivery'), value: cost(value.deliveryMinor) },
          { label: e('credit'), value: cost(value.creditMinor) },
          { label: e('coupons'), value: cost(value.couponsMinor) },
          { label: e('result'), value: signed(value.resultMinor), emphasis: true },
        ]}
      />
    </div>
  );

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={titleId} className="m-0 text-base font-semibold text-fg">
          {e('title')}
        </h2>
        <Badge tone="neutral">{e('assumed')}</Badge>
      </div>
      <form
        noValidate
        aria-labelledby={titleId}
        className="flex flex-col gap-4"
        onSubmit={(event) => void estimate(event)}
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FIELDS.map((field) => (
            <TextField
              key={field}
              label={e(`field.${field}`, { audience, symbol: text.symbol })}
              inputMode={field === 'members' || field === 'ordersPerMonth' ? 'numeric' : 'decimal'}
              autoComplete="off"
              value={form[field]}
              error={tried && read(field) === null ? e('number') : undefined}
              onChange={(event) => setForm({ ...form, [field]: event.target.value })}
            />
          ))}
        </div>
        {dirty ? <p className="m-0 text-sm text-fg-muted">{e('save-first')}</p> : null}
        <div>
          <Button type="submit" variant="secondary" loading={calls.pending} disabled={dirty}>
            {e('run')}
          </Button>
        </div>
      </form>
      <div aria-live="polite" className="flex flex-col gap-4 empty:hidden">
        {problem === null ? null : <Banner tone="critical">{te(problem as 'unknown')}</Banner>}
        {answer === null ? null : (
          <>
            {(answer.draft?.resultMinor ?? 0) < 0 ? (
              <Banner tone="attention">{e('below-zero')}</Banner>
            ) : null}
            <div className="grid gap-6 sm:grid-cols-2">
              {answer.draft === null ? null : result(t('draft'), answer.draft)}
              {answer.live === null ? null : result(e('live'), answer.live)}
            </div>
            <p className="m-0 text-sm text-fg-muted">{e('left-out')}</p>
          </>
        )}
      </div>
    </section>
  );
}
