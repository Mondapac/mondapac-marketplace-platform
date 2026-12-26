import { instantToLocal, localToInstant } from '../slides/zone-time.ts';
import type { PopupFormState } from './popup-form.ts';
import { MAX_WINDOW_DAYS } from './popup-types.ts';

// The ready choices of "When & how often" (popup upgrade PR 3.1). They only fill the fields of the
// form: the API keeps and checks the numbers and the two dates, never the name of a choice.

/** How often one browser sees the popup: most views in its life, and days of rest after a close. */
export const FREQUENCY_PRESETS = {
  gentle: { maxViews: '1', restDays: '14' },
  normal: { maxViews: '3', restDays: '7' },
  persistent: { maxViews: '5', restDays: '3' },
} as const;
export type FrequencyPreset = keyof typeof FREQUENCY_PRESETS;
export const FREQUENCIES = ['gentle', 'normal', 'persistent', 'custom'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

/** The preset whose numbers the form holds, else `custom`. */
export function frequencyOf(
  form: Pick<PopupFormState, 'maxViews' | 'restDays' | 'neverAgain'>,
): Frequency {
  if (form.neverAgain) return 'custom';
  for (const name of ['gentle', 'normal', 'persistent'] as const) {
    const preset = FREQUENCY_PRESETS[name];
    if (form.maxViews.trim() === preset.maxViews && form.restDays.trim() === preset.restDays) {
      return name;
    }
  }
  return 'custom';
}

export const WINDOW_PRESETS = ['weekend', 'week', 'month'] as const;
export type WindowPreset = (typeof WINDOW_PRESETS)[number];
const PRESET_DAYS = { week: 7, month: 30 } as const;

/** A datetime-local value moved by whole days on the same clock, optionally to another time. */
function moved(local: string, days: number, time = local.slice(11)): string {
  const date = new Date(`${local.slice(0, 10)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return `${date.toISOString().slice(0, 10)}T${time}`;
}

/**
 * The live window of a ready choice, as datetime-local values on the clock of `zone`. The weekend is
 * this one while it runs, else the next: Saturday 00:00 to Sunday 23:59. 7 and 30 days count from a
 * start that is still ahead, else from now.
 */
export function windowOf(
  preset: WindowPreset,
  startsAt: string,
  now: Date,
  zone: string,
): { readonly startsAt: string; readonly endsAt: string } {
  const today = instantToLocal(now.toISOString(), zone);
  if (preset === 'weekend') {
    // 0 is Sunday, on the calendar of the zone.
    const day = new Date(`${today.slice(0, 10)}T00:00:00Z`).getUTCDay();
    if (day === 0) return { startsAt: today, endsAt: moved(today, 0, '23:59') };
    if (day === 6) return { startsAt: today, endsAt: moved(today, 1, '23:59') };
    return { startsAt: moved(today, 6 - day, '00:00'), endsAt: moved(today, 7 - day, '23:59') };
  }
  const chosen = localToInstant(startsAt, zone);
  const start = chosen !== null && Date.parse(chosen) > now.getTime() ? startsAt : today;
  return { startsAt: start, endsAt: moved(start, PRESET_DAYS[preset]) };
}

/** Whether the two dates of the form are a window that can be saved and has not ended at `now`. */
export function isWindowAhead(
  form: Pick<PopupFormState, 'startsAt' | 'endsAt'>,
  now: Date,
  zone: string,
): boolean {
  const start = localToInstant(form.startsAt, zone);
  const end = localToInstant(form.endsAt, zone);
  if (start === null || end === null) return false;
  const length = Date.parse(end) - Date.parse(start);
  return length > 0 && length <= MAX_WINDOW_DAYS * 86_400_000 && Date.parse(end) > now.getTime();
}
