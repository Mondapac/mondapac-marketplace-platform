'use client';

import { Badge, Button, Icon, IconButton, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef } from 'react';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { clockOf, minuteOf, periodOf, spanOf, type PeriodDraft } from './hours.ts';
import { useHoursWords } from './wording.ts';

/** The hours a day starts with when nothing else is known. */
export const USUAL_HOURS: PeriodDraft = { start: '09:00', end: '17:00' };

/** After a break of an hour, up to three hours, never past midnight; empty when that does not fit. */
export function nextPeriod(periods: readonly PeriodDraft[]): PeriodDraft {
  const ends = periods.map((one) => {
    const read = periodOf(one);
    return read === null ? 0 : read.startMinute + read.lengthMinutes;
  });
  if (ends.length === 0) return USUAL_HOURS;
  const start = Math.max(...ends) + 60;
  return start >= 1440 || periods.some(({ end }) => minuteOf(end) === null)
    ? { start: '', end: '' }
    : { start: clockOf(start), end: clockOf(Math.min(start + 180, 1440)) };
}

/**
 * The opening hours of one day: a start and an end for each period. An end at or before its start
 * is on the next day, and says so. The last period has no Remove: a day without hours is closed,
 * which its switch says.
 */
export function PeriodsEditor({
  dayName,
  periods,
  max,
  error,
  onChange,
}: {
  /** Whose hours these are, for the names of the fields ("Monday"). */
  readonly dayName: string;
  readonly periods: readonly PeriodDraft[];
  readonly max: number;
  readonly error?: string | undefined;
  readonly onChange: (periods: readonly PeriodDraft[]) => void;
}) {
  const t = useTranslations('store-hours');
  const words = useHoursWords();
  const { ask, dialog } = useConfirmRemove();
  const errorId = useId();
  const root = useRef<HTMLDivElement>(null);
  const removed = useRef<number | null>(null);
  // The button that had the focus is gone with its period: the next one takes it, or Add hours.
  useEffect(() => {
    const index = removed.current;
    if (index === null) return;
    removed.current = null;
    const next = root.current?.querySelectorAll<HTMLElement>('[data-period] input')[index * 2];
    (next ?? root.current?.querySelector<HTMLElement>('[data-add-hours]'))?.focus();
  }, [periods]);
  const set = (index: number, change: Partial<PeriodDraft>) =>
    onChange(periods.map((one, i) => (i === index ? { ...one, ...change } : one)));

  // A missing time is one empty field; hours that run into each other are about all of them.
  const whole = periods.every(({ start, end }) => start !== '' && end !== '');

  return (
    <div ref={root} className="flex min-w-0 flex-col gap-2">
      {periods.map((one, index) => {
        const span = spanOf(one);
        const name = { day: dayName, number: index + 1 };
        const removeName = t('period.remove-name', {
          day: dayName,
          hours: periodOf(one) === null ? t('period.unfinished') : words.period(one),
        });
        const field = (edge: 'start' | 'end') => (
          <TextField
            type="time"
            hideFieldLabel
            className="px-2"
            invalid={error !== undefined && (whole || one[edge] === '')}
            describedBy={error === undefined ? undefined : errorId}
            label={t(`period.${edge}`, name)}
            value={one[edge]}
            onChange={(event) => set(index, { [edge]: event.target.value })}
          />
        );
        return (
          <div key={index} data-period className="flex flex-wrap items-center gap-2">
            <div className="grid w-full max-w-80 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
              {field('start')}
              <span aria-hidden="true" className="text-sm text-fg-muted">
                {t('period.to')}
              </span>
              {field('end')}
            </div>
            {span === null ? null : <Badge tone="neutral">{t(`period.span.${span}`)}</Badge>}
            {periods.length > 1 ? (
              <IconButton
                icon="trash"
                className="max-sm:ms-auto"
                label={t('period.remove', { name: removeName })}
                onClick={() =>
                  ask({
                    what: { name: removeName },
                    effect: 'save',
                    onConfirm: () => {
                      removed.current = index;
                      onChange(periods.filter((_, i) => i !== index));
                    },
                  })
                }
              />
            ) : null}
          </div>
        );
      })}
      {error === undefined ? null : (
        <p id={errorId} role="alert" className="text-sm text-critical-fg">
          {error}
        </p>
      )}
      {periods.length < max ? (
        <div>
          <Button
            variant="quiet"
            size="sm"
            data-add-hours
            aria-label={t('period.add-name', { day: dayName })}
            onClick={() => onChange([...periods, nextPeriod(periods)])}
          >
            <Icon name="plus" />
            {t('period.add')}
          </Button>
        </div>
      ) : null}
      {dialog}
    </div>
  );
}
