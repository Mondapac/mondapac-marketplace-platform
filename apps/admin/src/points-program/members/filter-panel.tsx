'use client';

import { Button, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import {
  FILTER_KEYS,
  fromDayOf,
  joinedFromOf,
  joinedToOf,
  toDayOf,
  type FilterKey,
  type Filters,
} from './types.ts';

/** Whole points as an admin types them; the balance can be below zero. */
const POINTS: Partial<Record<FilterKey, RegExp>> = {
  minPoints: /^-?[0-9]{1,9}$/,
  maxPoints: /^-?[0-9]{1,9}$/,
  minPending: /^[0-9]{1,9}$/,
};

/** The filters of the members list: usable points, waiting points and the day of joining. */
export function PointsFilterPanel({
  filters,
  zone,
  onApply,
  close,
}: {
  readonly filters: Filters;
  /** The zone of the days typed here. */
  readonly zone: string;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useTranslations('points-program.members.filter');
  const ts = useTranslations('sales-lists.filter');
  const [draft, setDraft] = useState<Record<FilterKey, string>>(() => ({
    minPoints: filters.minPoints ?? '',
    maxPoints: filters.maxPoints ?? '',
    minPending: filters.minPending ?? '',
    joinedFrom: filters.joinedFrom === undefined ? '' : fromDayOf(filters.joinedFrom, zone),
    joinedTo: filters.joinedTo === undefined ? '' : toDayOf(filters.joinedTo, zone),
  }));
  const [errors, setErrors] = useState<Partial<Record<FilterKey, string>>>({});

  function apply(event: FormEvent) {
    event.preventDefault();
    const problems: Partial<Record<FilterKey, string>> = {};
    const next: Partial<Record<FilterKey, string>> = {};
    for (const key of FILTER_KEYS) {
      const typed = draft[key].trim();
      if (typed === '') continue;
      const points = POINTS[key];
      if (points !== undefined) {
        if (points.test(typed)) next[key] = String(Number(typed));
        else problems[key] = t(key === 'minPending' ? 'error.waiting' : 'error.points');
        continue;
      }
      const instant = (key === 'joinedFrom' ? joinedFromOf : joinedToOf)(typed, zone);
      if (instant === null) problems[key] = t('error.day');
      else next[key] = instant;
    }
    if (next.minPoints !== undefined && next.maxPoints !== undefined)
      if (Number(next.minPoints) > Number(next.maxPoints))
        problems.maxPoints = t('error.points-range');
    if (next.joinedFrom !== undefined && next.joinedTo !== undefined)
      if (next.joinedFrom >= next.joinedTo) problems.joinedTo = t('error.day-range');
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    onApply(next);
    close();
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={apply} noValidate>
      <h2 className="text-base font-semibold">{t('title')}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {FILTER_KEYS.map((key) => (
          <TextField
            key={key}
            {...(POINTS[key] === undefined ? { type: 'date' } : { inputMode: 'numeric' as const })}
            label={t(`name.${key}`)}
            value={draft[key]}
            error={errors[key]}
            onChange={(event) => setDraft((now) => ({ ...now, [key]: event.target.value }))}
          />
        ))}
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
