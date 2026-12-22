// A showcase's weekly recurrence (showcases phase 5): on the ticked weekdays, from a start time to
// an end time on the Market's clock, inside the showcase's dates, which then need an end date. The
// presets are labels the admin picks; each fills a suggestion the admin can change, and the dates of
// Ramadan and Eid are the showcase's start and end dates, which the admin enters. The API checks
// everything again (storefront domain/showcase-recurrence.ts).

/** ISO weekdays: 1 Monday to 7 Sunday. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const RECURRENCE_PRESETS = ['custom', 'weekend', 'ramadan', 'eid'] as const;
export type RecurrencePreset = (typeof RECURRENCE_PRESETS)[number];
/** Presets that stand for dates: the showcase needs a start date too. */
const DATED: readonly string[] = ['ramadan', 'eid'];

/** As the API sends and takes it; `to` may be `24:00` (end of the day). */
export interface ShowcaseRecurrence {
  readonly preset: RecurrencePreset;
  readonly days: readonly number[];
  readonly from: string;
  readonly to: string;
}

/** What the form holds: the switch, the preset, the ticked days and two `HH:MM` times. */
export interface RecurrenceForm {
  readonly repeat: boolean;
  readonly preset: RecurrencePreset;
  readonly days: readonly number[];
  readonly from: string;
  /** `00:00` here is the end of the day (`24:00` to the API). */
  readonly to: string;
}

export const NO_RECURRENCE: RecurrenceForm = {
  repeat: false,
  preset: 'custom',
  days: [],
  from: '09:00',
  to: '17:00',
};

/** The suggestion a preset fills in (the admin may change every part of it). */
export const PRESET_SUGGESTIONS: Readonly<
  Record<RecurrencePreset, Pick<RecurrenceForm, 'days' | 'from' | 'to'> | null>
> = {
  custom: null,
  weekend: { days: [6, 7], from: '00:00', to: '00:00' },
  ramadan: { days: [1, 2, 3, 4, 5, 6, 7], from: '17:00', to: '02:00' },
  eid: { days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '00:00' },
};

export function recurrenceFormOf(
  recurrence: ShowcaseRecurrence | null | undefined,
): RecurrenceForm {
  if (recurrence == null) return NO_RECURRENCE;
  return {
    repeat: true,
    preset: recurrence.preset,
    days: [...recurrence.days],
    from: recurrence.from,
    to: recurrence.to === '24:00' ? '00:00' : recurrence.to,
  };
}

/** The form after a preset is picked: its suggestion, or the days and times as they were. */
export function withPreset(form: RecurrenceForm, preset: RecurrencePreset): RecurrenceForm {
  const suggestion = PRESET_SUGGESTIONS[preset];
  return suggestion === null ? { ...form, preset } : { ...form, preset, ...suggestion };
}

const CLOCK = /^([01][0-9]|2[0-3]):[0-5][0-9]$/u;

export type RecurrenceCode = 'days' | 'time' | 'same' | 'needs-end' | 'needs-start';

/** The panel's own check of the recurrence against the dates; null when it may be sent. */
export function recurrenceProblem(
  form: RecurrenceForm,
  dates: { readonly startsAt: string; readonly endsAt: string },
): RecurrenceCode | null {
  if (!form.repeat) return null;
  if (form.days.length === 0) return 'days';
  if (!CLOCK.test(form.from) || !CLOCK.test(form.to)) return 'time';
  if (form.from === form.to && form.from !== '00:00') return 'same';
  if (dates.endsAt === '') return 'needs-end';
  if (DATED.includes(form.preset) && dates.startsAt === '') return 'needs-start';
  return null;
}

/** The body the API takes: null for no recurrence. A `00:00` end is the end of the day. */
export function recurrenceBodyOf(form: RecurrenceForm): ShowcaseRecurrence | null {
  if (!form.repeat) return null;
  return {
    preset: form.preset,
    days: [...new Set(form.days)].sort((a, b) => a - b),
    from: form.from,
    to: form.to === '00:00' ? '24:00' : form.to,
  };
}

const minutes = (time: string): number =>
  time === '24:00' ? 1440 : Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

const ISO_DAY: Readonly<Record<string, number>> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

/** The weekday (1 to 7) and minute of the day of `now` on the clock of `zone`. */
function wallClock(now: Date, zone: string): { day: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    day: ISO_DAY[part('weekday')] ?? 0,
    minute: Number(part('hour')) * 60 + Number(part('minute')),
  };
}

/**
 * Whether buyers are inside one of the slots at `now` on the Market's clock (a note for the
 * admin; the API decides what buyers see). A slot whose end is before its start runs past midnight.
 */
export function inSlotNow(recurrence: ShowcaseRecurrence, now: Date, zone: string): boolean {
  const { day, minute } = wallClock(now, zone);
  const from = minutes(recurrence.from);
  const to = minutes(recurrence.to);
  const on = (d: number) => recurrence.days.includes(d);
  if (to > from) return on(day) && minute >= from && minute < to;
  const yesterday = day === 1 ? 7 : day - 1;
  return (on(day) && minute >= from) || (on(yesterday) && minute < to);
}
