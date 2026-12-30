import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { MonthEndMonth } from './month-end';
import type { MonthEndFigures } from './month-end-figures';

/**
 * A request for a package of one month, and what came of it (accounting 3.2). Only a `ready` one has a
 * version and a file; `unchanged` means that nothing of the month is different from the last version.
 */
export type MonthEndState = 'waiting' | 'ready' | 'unchanged' | 'failed';

/**
 * Why there is no package. `history-not-ready`: older orders are still being read. `not-tied`: two books of
 * ours do not agree. `storage-unavailable`: no place for the file. `too-large`: more rows than a file takes.
 */
export const MONTH_END_FAILURES = [
  'history-not-ready',
  'not-tied',
  'storage-unavailable',
  'too-large',
  'unexpected',
] as const;
export type MonthEndFailure = (typeof MONTH_END_FAILURES)[number];

export interface MonthEndRequest {
  readonly id: Id<'MonthEndPackage'>;
  readonly month: MonthEndMonth;
  /** Null: the worker, by itself. */
  readonly requestedBy: Id<'Account'> | null;
  readonly requestedAt: Temporal.Instant;
}

export interface MonthEndFile {
  readonly objectKey: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface MonthEndPackage extends MonthEndRequest {
  readonly state: MonthEndState;
  readonly finishedAt: Temporal.Instant | null;
  readonly failure: MonthEndFailure | null;
  readonly version: number | null;
  readonly file: MonthEndFile | null;
  readonly figures: MonthEndFigures | null;
  /** The file was deleted because the time to keep it is over. */
  readonly purgedAt: Temporal.Instant | null;
}

/** Failures that end by themselves, so the worker's tries are not counted for them. */
export const MONTH_END_PASSING_FAILURES: readonly MonthEndFailure[] = [
  'history-not-ready',
  'storage-unavailable',
];

/** Minutes after an answer in which an admin does not get another build of the month. */
export const MONTH_END_REST_MINUTES = 5;

/**
 * Rows a package holds, in all its tables together, and what one read of a part may give: the workbook is
 * made in memory. A month with more has none, never a cut one.
 */
export const MONTH_END_MAX_ROWS = 50_000;
/** A build that is older than this died with its process, and is taken again, this often at most. */
export const MONTH_END_LEASE_MINUTES = 15;
export const MONTH_END_MAX_TAKES = 3;

/** The day before which a file is deleted: the calendar years of the law rule, from the day it was made. */
export const monthEndPurgeEdge = (now: Temporal.Instant, years: number): Temporal.Instant =>
  now.toZonedDateTimeISO('UTC').subtract({ years }).toInstant();

/** The file's name for the person who downloads it. */
export const monthEndFileName = (marketId: string, month: MonthEndMonth, version: number): string =>
  `mondapac-month-end-${marketId.toLowerCase()}-${month}-v${version}.zip`;
