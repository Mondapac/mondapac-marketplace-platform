import { localToInstant } from '../content/slides/zone-time.ts';
import { ASSISTANT_FEATURES, type AssistantLimits, type AssistantValue } from './types.ts';

/** What the assistant fields hold while typed: numbers as text, the spend cap in US dollars. */
export interface AssistantForm {
  readonly enabled: boolean;
  readonly messagesPerMonth: string;
  readonly filesPerMonth: string;
  readonly rowsPerFile: string;
  readonly features: readonly string[];
  /** US dollars, up to 2 decimals, e.g. `0.50`. */
  readonly dailySpendCapUsd: string;
}

export type NumberField = 'messagesPerMonth' | 'filesPerMonth' | 'rowsPerFile' | 'dailySpendCapUsd';
export type AssistantFormErrors = Partial<Record<NumberField, true>>;

const MICRO = 1_000_000;

/** The form's start: the value shown, or every limit at 0 and off for a plan with none. */
export function assistantFormOf(value: AssistantValue | null): AssistantForm {
  if (value === null) {
    return {
      enabled: false,
      messagesPerMonth: '0',
      filesPerMonth: '0',
      rowsPerFile: '0',
      features: [],
      dailySpendCapUsd: '0.00',
    };
  }
  return {
    enabled: value.enabled,
    messagesPerMonth: String(value.messagesPerMonth),
    filesPerMonth: String(value.filesPerMonth),
    rowsPerFile: String(value.rowsPerFile),
    features: ASSISTANT_FEATURES.filter((f) => value.features.includes(f)),
    dailySpendCapUsd: usdOf(value.dailySpendCapMicroUsd),
  };
}

/** Micro US dollars as dollars with 2 decimals (cents; the cap is never finer in the panel). */
export function usdOf(micro: number): string {
  return (Math.round(micro / 10_000) / 100).toFixed(2);
}

function wholeIn(text: string, max: number): number | null {
  const trimmed = text.trim();
  if (!/^[0-9]{1,9}$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n <= max ? n : null;
}

function microIn(text: string, maxMicro: number): number | null {
  const trimmed = text.trim();
  if (!/^[0-9]{1,6}(\.[0-9]{1,2})?$/.test(trimmed)) return null;
  const [whole = '0', cents = ''] = trimmed.split('.');
  const micro = Number(whole) * MICRO + Number(cents.padEnd(2, '0')) * 10_000;
  return micro <= maxMicro ? micro : null;
}

export type AssistantBody =
  | { readonly ok: true; readonly value: AssistantValue }
  | { readonly ok: false; readonly errors: AssistantFormErrors };

/** The whole value to send, or which numbers are out of range. The API checks every rule again. */
export function assistantValueOf(form: AssistantForm, limits: AssistantLimits): AssistantBody {
  const messages = wholeIn(form.messagesPerMonth, limits.messagesPerMonth);
  const files = wholeIn(form.filesPerMonth, limits.filesPerMonth);
  const rows = wholeIn(form.rowsPerFile, limits.rowsPerFile);
  const cap = microIn(form.dailySpendCapUsd, limits.dailySpendCapMicroUsd);
  const errors: AssistantFormErrors = {};
  if (messages === null) errors.messagesPerMonth = true;
  if (files === null) errors.filesPerMonth = true;
  if (rows === null) errors.rowsPerFile = true;
  if (cap === null) errors.dailySpendCapUsd = true;
  if (messages === null || files === null || rows === null || cap === null) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      enabled: form.enabled,
      messagesPerMonth: messages,
      filesPerMonth: files,
      rowsPerFile: rows,
      features: ASSISTANT_FEATURES.filter((f) => form.features.includes(f)),
      dailySpendCapMicroUsd: cap,
    },
  };
}

export function sameForm(a: AssistantForm, b: AssistantForm): boolean {
  return (
    a.enabled === b.enabled &&
    a.messagesPerMonth === b.messagesPerMonth &&
    a.filesPerMonth === b.filesPerMonth &&
    a.rowsPerFile === b.rowsPerFile &&
    a.dailySpendCapUsd === b.dailySpendCapUsd &&
    a.features.length === b.features.length &&
    a.features.every((f) => b.features.includes(f))
  );
}

/**
 * The end of an override: the last minute of the chosen day on the admin's clock, as an instant.
 * null for a date that is not a date (the API refuses an end under 1 hour or past 366 days).
 */
export function endsAtOf(date: string, zone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return localToInstant(`${date}T23:59`, zone);
}
