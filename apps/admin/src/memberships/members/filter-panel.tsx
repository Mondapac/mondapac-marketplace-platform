'use client';

import { Button, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { decimalsOf, isMore, parseAmount } from '../../wallet/money.ts';
import { byRank } from '../builder/types.ts';
import {
  SOURCES,
  fromDayOf,
  toDayOf,
  untilFromOf,
  untilToOf,
  type Filters,
  type ProgramOption,
} from './types.ts';
import { useMemberText } from './use-member-text.ts';

/** Minor units as the amount an admin types ("25000" is "250"); an odd currency shows nothing. */
function typedAmount(minor: string | undefined, currency: string): string {
  const decimals = decimalsOf(currency);
  if (minor === undefined || decimals === null) return '';
  const padded = minor.padStart(decimals + 1, '0');
  const fraction = decimals === 0 ? '' : padded.slice(-decimals);
  const whole = decimals === 0 ? padded : padded.slice(0, -decimals);
  return /^0*$/.test(fraction) ? whole : `${whole}.${fraction}`;
}

type Field = 'untilFrom' | 'untilTo' | 'minSpend' | 'maxSpend' | 'minOrders';

/** The filters of the Members list: program, level, way in, last day, spend and orders. */
export function MembersFilterPanel({
  filters,
  programs,
  currency,
  zone,
  onApply,
  close,
}: {
  readonly filters: Filters;
  readonly programs: readonly ProgramOption[];
  readonly currency: string;
  /** The zone of the days typed here. */
  readonly zone: string;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useTranslations('memberships.members.filter');
  const ts = useTranslations('sales-lists.filter');
  const text = useMemberText();
  const [draft, setDraft] = useState(() => ({
    programId: filters.programId ?? '',
    planId: filters.planId ?? '',
    source: filters.source ?? '',
    untilFrom: filters.untilFrom === undefined ? '' : fromDayOf(filters.untilFrom, zone),
    untilTo: filters.untilTo === undefined ? '' : toDayOf(filters.untilTo, zone),
    minSpend: typedAmount(filters.minSpend, currency),
    maxSpend: typedAmount(filters.maxSpend, currency),
    minOrders: filters.minOrders ?? '',
  }));
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const set = (patch: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...patch }));
  const shown = programs.filter(({ id }) => draft.programId === '' || id === draft.programId);

  function apply(event: FormEvent) {
    event.preventDefault();
    const problems: Partial<Record<Field, string>> = {};
    const next: Record<string, string> = {};
    for (const key of ['programId', 'planId', 'source'] as const)
      if (draft[key] !== '') next[key] = draft[key];
    for (const [key, instantOf] of [
      ['untilFrom', untilFromOf],
      ['untilTo', untilToOf],
    ] as const) {
      if (draft[key] === '') continue;
      const instant = instantOf(draft[key], zone);
      if (instant === null) problems[key] = t('error.day');
      else next[key] = instant;
    }
    if (draft.untilFrom !== '' && draft.untilTo !== '' && draft.untilTo < draft.untilFrom)
      problems.untilTo = t('error.day-range');
    for (const key of ['minSpend', 'maxSpend'] as const) {
      if (draft[key].trim() === '') continue;
      const amount = parseAmount(draft[key], currency);
      if (amount.ok) next[key] = amount.minor;
      else problems[key] = t('error.amount', { currency });
    }
    if (next.minSpend !== undefined && next.maxSpend !== undefined)
      if (isMore(next.minSpend, next.maxSpend)) problems.maxSpend = t('error.amount-range');
    const orders = draft.minOrders.trim();
    if (orders !== '') {
      if (/^[1-9][0-9]{0,5}$/.test(orders)) next.minOrders = orders;
      else problems.minOrders = t('error.orders');
    }
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    onApply(next);
    close();
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={apply} noValidate>
      <h2 className="text-base font-semibold">{t('title')}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label={t('name.programId')}
          value={draft.programId}
          placeholder={t('any')}
          options={programs.map(({ id, name }) => ({ value: id, label: name }))}
          // A plan belongs to one program: another program starts with any of its plans.
          onChange={(event) => set({ programId: event.target.value, planId: '' })}
        />
        <Select
          label={t('name.planId')}
          value={draft.planId}
          placeholder={t('any')}
          options={shown.flatMap((program) =>
            byRank(program.plans).map((plan) => ({
              value: plan.id,
              label: shown.length > 1 ? `${program.name}: ${plan.name}` : plan.name,
            })),
          )}
          onChange={(event) => set({ planId: event.target.value })}
        />
        <Select
          label={t('name.source')}
          value={draft.source}
          placeholder={t('any')}
          options={SOURCES.map((source) => ({ value: source, label: text.source(source) }))}
          onChange={(event) => set({ source: event.target.value })}
        />
        <TextField
          label={t('name.minOrders')}
          inputMode="numeric"
          value={draft.minOrders}
          error={errors.minOrders}
          onChange={(event) => set({ minOrders: event.target.value })}
        />
        <TextField
          label={t('name.minSpend', { currency })}
          inputMode="decimal"
          value={draft.minSpend}
          error={errors.minSpend}
          onChange={(event) => set({ minSpend: event.target.value })}
        />
        <TextField
          label={t('name.maxSpend', { currency })}
          inputMode="decimal"
          value={draft.maxSpend}
          error={errors.maxSpend}
          onChange={(event) => set({ maxSpend: event.target.value })}
        />
        <TextField
          type="date"
          label={t('name.untilFrom')}
          value={draft.untilFrom}
          error={errors.untilFrom}
          onChange={(event) => set({ untilFrom: event.target.value })}
        />
        <TextField
          type="date"
          label={t('name.untilTo')}
          value={draft.untilTo}
          error={errors.untilTo}
          onChange={(event) => set({ untilTo: event.target.value })}
        />
      </div>
      <div className="flex justify-end gap-2 border-t border-line-row pt-4">
        <Button type="button" variant="secondary" onClick={close}>
          {ts('cancel')}
        </Button>
        <Button type="submit">{ts('apply')}</Button>
      </div>
    </form>
  );
}
