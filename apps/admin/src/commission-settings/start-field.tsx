import { Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { firstStartDay, placeOf } from '../tax/rates.ts';

/** When a change starts: null, as soon as its wait allows; else a day of the Market. */
export type ChosenStart = string | null;

/** Whether a day is far enough ahead to ask about; the server decides the wait. */
export const isStartDay = (start: ChosenStart, now: string, timeZone: string): boolean =>
  start === null || start >= firstStartDay(now, timeZone);

/** The start of a payout term: as soon as it may, or on a day. */
export function StartField({
  start,
  now,
  timeZone,
  tried,
  onChange,
}: {
  readonly start: ChosenStart;
  readonly now: string;
  readonly timeZone: string;
  readonly tried: boolean;
  readonly onChange: (start: ChosenStart) => void;
}) {
  const t = useTranslations('commission-settings');
  return (
    <>
      <Select
        label={t('start.label')}
        value={start === null ? 'soon' : 'day'}
        options={['soon', 'day'].map((value) => ({ value, label: t(`start.${value}`) }))}
        onChange={(event) => onChange(event.target.value === 'soon' ? null : '')}
      />
      {start === null ? null : (
        <StartDayField {...{ now, timeZone, tried, onChange }} day={start} />
      )}
    </>
  );
}

export function StartDayField({
  day,
  now,
  timeZone,
  tried,
  onChange,
}: {
  readonly day: string;
  readonly now: string;
  readonly timeZone: string;
  readonly tried: boolean;
  readonly onChange: (day: string) => void;
}) {
  const t = useTranslations('commission-settings');
  const wrong = tried && !isStartDay(day, now, timeZone);
  return (
    <TextField
      type="date"
      label={t('change.day')}
      help={t('change.day-help', { place: placeOf(timeZone) })}
      min={firstStartDay(now, timeZone)}
      value={day}
      error={wrong ? t(day === '' ? 'day-required' : 'day-past') : undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
