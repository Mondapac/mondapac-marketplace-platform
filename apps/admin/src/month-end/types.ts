// Accounting > Month end (accounting 3.2): the answers of reporting/admin/month-ends (apps/api reporting
// month-end.dto.ts). Amounts are minor units as text; null is not known, never 0.

export const MONTH_END_VIEW_PERMISSION = 'reporting.month-end.view';
export const MONTH_END_CREATE_PERMISSION = 'reporting.month-end.create';
export const MONTH_END_DOWNLOAD_PERMISSION = 'reporting.month-end.download';
export const MONTH_ENDS_PATH = 'reporting/admin/month-ends';
export const MONTH_END_HREF = '/month-end';

export const monthEndFilePath = (month: string, version: number) =>
  `${MONTH_ENDS_PATH}/${month}/packages/${version}/file`;

/** A calendar month, `YYYY-MM`. */
export const MONTH = /^20[0-9]{2}-(0[1-9]|1[0-2])$/;

export const FAILURES = [
  'history-not-ready',
  'not-tied',
  'storage-unavailable',
  'too-large',
  'unexpected',
] as const;

export interface MonthEndLine {
  /** `<part>.<name>`. */
  readonly line: string;
  readonly unit: string;
  readonly currency: string;
  readonly value: string | null;
}

export interface MonthEndChange {
  readonly line: string;
  readonly unit: string;
  readonly currency: string;
  readonly wasThere: boolean;
  readonly isThere: boolean;
  readonly before: string | null;
  readonly after: string | null;
  readonly difference: string | null;
}

export interface MonthEndVersion {
  readonly version: number;
  readonly madeAt: string;
  readonly byAdmin: boolean;
  readonly incomplete: boolean;
  readonly bytes: number;
  readonly purgedAt: string | null;
}

export interface MonthEndRequest {
  readonly state: string;
  readonly requestedAt: string;
  readonly finishedAt: string | null;
  readonly failure: string | null;
}

export interface MonthEndRow {
  readonly month: string;
  readonly latest: MonthEndVersion | null;
  readonly lastRequest: MonthEndRequest | null;
  readonly highlights: readonly MonthEndLine[];
}

export interface MonthEndList {
  readonly currency: string;
  readonly timeZone: string;
  readonly year: number;
  readonly years: readonly number[];
  readonly months: readonly MonthEndRow[];
}

export interface MonthEndDetail {
  readonly month: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly lastRequest: MonthEndRequest | null;
  readonly versions: readonly MonthEndVersion[];
  readonly lines: readonly MonthEndLine[];
  readonly changes: {
    readonly lines: readonly MonthEndChange[];
    readonly parts: readonly string[];
  } | null;
}

/** What the person may do besides reading. */
export interface MonthEndKeys {
  readonly create: boolean;
  readonly download: boolean;
}

export type MonthEndStatus = 'waiting' | 'failed' | 'purged' | 'incomplete' | 'ready' | 'none';

/** One word for a month: what happens now goes before what is there. */
export function statusOf(
  latest: MonthEndVersion | null,
  lastRequest: MonthEndRequest | null,
): MonthEndStatus {
  if (lastRequest?.state === 'waiting') return 'waiting';
  if (lastRequest?.state === 'failed') return 'failed';
  if (latest === null) return 'none';
  if (latest.purgedAt !== null) return 'purged';
  return latest.incomplete ? 'incomplete' : 'ready';
}
