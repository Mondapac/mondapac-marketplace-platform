import { MAX_DAYS, PERIOD_CODE, type TaxSetting, type TaxSettings } from './settings-types.ts';

/** What the admin sees in the settings that save with the Save bar. */
export interface TaxDraft {
  readonly period: string;
}

export const settingOf = (saved: TaxSettings, code: string): TaxSetting => {
  const found = saved.settings.find((setting) => setting.code === code);
  if (found === undefined) throw new Error(`The API sent no ${code}.`);
  return found;
};

export const toDraft = (saved: TaxSettings): TaxDraft => ({
  period: settingOf(saved, PERIOD_CODE).value,
});

/** The value a typed number of days would store; null for one that cannot be saved. */
export function daysValue(text: string): string | null {
  const typed = text.trim();
  if (!/^\d{1,3}$/.test(typed)) return null;
  const value = Number(typed);
  return value > MAX_DAYS ? null : String(value);
}

/** The value each field would store. */
export const valuesOf = (draft: TaxDraft): Readonly<Record<string, string>> => ({
  [PERIOD_CODE]: draft.period,
});
