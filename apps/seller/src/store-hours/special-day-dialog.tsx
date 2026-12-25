'use client';

import { Button, Dialog, SwitchRow, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { addDays, countDays, dayProblem, daysBetween, isDate, type SpecialGroup } from './hours.ts';
import { PeriodsEditor, USUAL_HOURS } from './periods-editor.tsx';
import { LABEL_MAX, type StoreHoursView } from './types.ts';
import { useHoursWords } from './wording.ts';

type Field = 'first' | 'last' | 'hours';

/** One special day, or several in a row: the dates, closed or open, the hours and a name. */
export function SpecialDayDialog({
  group,
  label,
  others,
  today,
  limits,
  onApply,
  onClose,
}: {
  /** The row being changed; null: a new one. */
  readonly group: SpecialGroup | null;
  readonly label: string;
  /** The other special days: a date is in one of them at most. */
  readonly others: readonly SpecialGroup[];
  readonly today: string;
  readonly limits: StoreHoursView['limits'];
  readonly onApply: (group: SpecialGroup) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('store-hours');
  const words = useHoursWords();
  const [first, setFirst] = useState(group?.first ?? '');
  const [last, setLast] = useState(group === null || group.first === group.last ? '' : group.last);
  const [open, setOpen] = useState(group !== null && group.periods.length > 0);
  const [periods, setPeriods] = useState(
    group === null || group.periods.length === 0 ? [USUAL_HOURS] : group.periods,
  );
  const [name, setName] = useState(label);
  const [tried, setTried] = useState(false);
  const furthest = addDays(today, limits.daysAheadMax);
  const end = last === '' ? first : last;

  const errors: Partial<Record<Field, string>> = {};
  if (!isDate(first)) errors.first = t('dialog.error.first');
  else if (first < today) errors.first = t('dialog.error.past');
  else if (first > furthest)
    errors.first = t('dialog.error.too-far', { date: words.date(furthest) });
  else if (end < first) errors.last = t('dialog.error.order');
  else if (end > furthest) errors.last = t('dialog.error.too-far', { date: words.date(furthest) });
  else {
    const days = daysBetween(first, end);
    const taken = others.find((one) => one.first <= end && first <= one.last);
    if (taken !== undefined) {
      errors.first = t('dialog.error.taken', { range: words.range(taken) });
    } else if (days + countDays(others) > limits.specialDaysMax) {
      errors.last = t('dialog.error.too-many', { max: limits.specialDaysMax });
    } else if (!open && days > limits.closedDaysMax) {
      errors.last = t('error.closed-too-long', { max: limits.closedDaysMax });
    }
  }
  const hours = open ? dayProblem(periods) : null;
  if (hours !== null) errors.hours = words.problem(hours);
  const shown = (field: Field) => (tried ? errors[field] : undefined);

  const apply = () => {
    setTried(true);
    if (Object.keys(errors).length > 0) return;
    onApply({ first, last: end, periods: open ? periods : [], label: name.trim() });
  };

  return (
    <Dialog
      open
      size="form"
      title={t(group === null ? 'dialog.add-title' : 'dialog.edit-title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button onClick={apply}>{t(group === null ? 'dialog.add' : 'dialog.apply')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            type="date"
            label={t('dialog.first')}
            value={first}
            min={today}
            max={furthest}
            error={shown('first')}
            announceError
            onChange={(event) => setFirst(event.target.value)}
          />
          <TextField
            type="date"
            label={t('dialog.last')}
            optionalLabel={t('dialog.optional')}
            help={t('dialog.last-help')}
            value={last}
            min={first === '' ? today : first}
            max={furthest}
            error={shown('last')}
            announceError
            onChange={(event) => setLast(event.target.value)}
          />
        </div>
        <SwitchRow
          label={t('dialog.open')}
          help={t('dialog.open-help')}
          checked={open}
          onCheckedChange={setOpen}
          onText={t('open')}
          offText={t('closed')}
        />
        {open ? (
          <PeriodsEditor
            dayName={t('dialog.day')}
            periods={periods}
            max={limits.periodsPerDayMax}
            error={shown('hours')}
            onChange={setPeriods}
          />
        ) : null}
        <TextField
          label={t('dialog.name')}
          optionalLabel={t('dialog.optional')}
          help={t('dialog.name-help')}
          maxLength={LABEL_MAX}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
    </Dialog>
  );
}
