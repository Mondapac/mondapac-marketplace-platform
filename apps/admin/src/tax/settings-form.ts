import { inputOf, minorOf } from '../shipping/money.ts';
import {
  MAX_DAYS,
  MAX_PERCENT,
  MIN_PERCENT,
  PERCENT_CODE,
  PERIOD_CODE,
  THRESHOLD_CODE,
  type TaxSetting,
  type TaxSettings,
} from './settings-types.ts';

/** What the admin sees in the three plain settings; an empty threshold sends no warning. */
export interface TaxDraft {
  readonly threshold: string;
  readonly percent: string;
  readonly period: string;
}

export const settingOf = (saved: TaxSettings, code: string): TaxSetting => {
  const found = saved.settings.find((setting) => setting.code === code);
  if (found === undefined) throw new Error(`The API sent no ${code}.`);
  return found;
};

/** The minor units of a stored threshold ("AUD:7500000"), or null for "none". */
export function thresholdMinor(value: string): string | null {
  const [, minor] = value.split(':');
  return minor ?? null;
}

export function toDraft(saved: TaxSettings): TaxDraft {
  const minor = thresholdMinor(settingOf(saved, THRESHOLD_CODE).value);
  return {
    threshold: minor === null ? '' : inputOf(minor, saved.currency),
    percent: settingOf(saved, PERCENT_CODE).value,
    period: settingOf(saved, PERIOD_CODE).value,
  };
}

/** The stored form of a typed threshold; null when it is not an amount above zero. */
export function thresholdValue(text: string, currency: string): string | null {
  if (text.trim() === '') return 'none';
  const minor = minorOf(text.replaceAll(',', ''), currency);
  return minor === null || minor === 0 ? null : `${currency}:${minor}`;
}

const wholeNumber = (text: string, min: number, max: number): string | null => {
  const typed = text.trim();
  if (!/^\d{1,3}$/.test(typed)) return null;
  const value = Number(typed);
  return value < min || value > max ? null : String(value);
};
export const percentValue = (text: string) => wholeNumber(text, MIN_PERCENT, MAX_PERCENT);
export const daysValue = (text: string) => wholeNumber(text, 0, MAX_DAYS);

/** The value each field would store; null for one that cannot be saved. */
export function valuesOf(
  draft: TaxDraft,
  currency: string,
): Readonly<Record<string, string | null>> {
  return {
    [THRESHOLD_CODE]: thresholdValue(draft.threshold, currency),
    [PERCENT_CODE]: percentValue(draft.percent),
    [PERIOD_CODE]: draft.period,
  };
}
