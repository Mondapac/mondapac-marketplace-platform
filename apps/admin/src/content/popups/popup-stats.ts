import { callApi } from '../../api/client.ts';
import { statsSpan } from '../showcases/showcase-stats.ts';

// The popup numbers as the admin panel reads them (engagement: admin-popup-stats.controller.ts,
// popup upgrade PR 2.1): how often a popup was shown, used (its button) and closed per UTC day and
// screen class. The numbers are approximate (anyone can send a live popup's id), so the screens say
// so and nothing here ranks, picks or pays by them.

export const POPUP_STATS_API_PATH = 'engagement/admin/popup-stats';
/** The days of the Performance card; the same number of days before them is the comparison. */
export const PERFORMANCE_DAYS = 14;
const DAY_MS = 86_400_000;

export interface PopupCounts {
  readonly shown: number;
  readonly used: number;
  readonly closed: number;
}
export interface PopupStatsDay extends PopupCounts {
  readonly day: string;
  readonly phone: PopupCounts;
  readonly desktop: PopupCounts;
}
interface StatsAnswer {
  readonly popups: readonly { readonly popupId: string; readonly days: readonly PopupStatsDay[] }[];
}

/** One period of the card: its sums, the times shown on phones and the times shown per day. */
export interface PopupPeriod extends PopupCounts {
  readonly onPhones: number;
  /** Every day of the period in order, a day without a count as 0. */
  readonly days: readonly { readonly day: string; readonly shown: number }[];
}
export interface PopupPerformanceNumbers {
  readonly current: PopupPeriod;
  readonly before: PopupPeriod;
}

const period = (rows: ReadonlyMap<string, PopupStatsDay>, first: number): PopupPeriod => {
  const days = Array.from({ length: PERFORMANCE_DAYS }, (_, n) =>
    new Date(first + n * DAY_MS).toISOString().slice(0, 10),
  );
  const found = days.flatMap((day) => rows.get(day) ?? []);
  const sum = (pick: (row: PopupStatsDay) => number) =>
    found.reduce((total, row) => total + pick(row), 0);
  return {
    shown: sum((row) => row.shown),
    used: sum((row) => row.used),
    closed: sum((row) => row.closed),
    onPhones: sum((row) => row.phone.shown),
    days: days.map((day) => ({ day, shown: rows.get(day)?.shown ?? 0 })),
  };
};

/**
 * A popup's last {@link PERFORMANCE_DAYS} finished UTC days (up to yesterday: a day that still runs
 * would always look worse than a whole one) and as many before them, in one read; null when the
 * read failed.
 */
export async function readPopupPerformance(
  popupId: string,
  now: Date = new Date(),
): Promise<PopupPerformanceNumbers | null> {
  const span = statsSpan(PERFORMANCE_DAYS * 2, new Date(now.getTime() - DAY_MS));
  const params = new URLSearchParams({ ids: popupId, ...span });
  const result = await callApi<StatsAnswer>('GET', `${POPUP_STATS_API_PATH}?${params}`);
  if (!result.ok) return null;
  const { popups } = result.body;
  if (!Array.isArray(result.body.popups)) return null;
  const entry = popups.find((popup) => popup.popupId === popupId);
  const rows = new Map<string, PopupStatsDay>((entry?.days ?? []).map((row) => [row.day, row]));
  const first = Date.parse(span.from);
  return {
    current: period(rows, first + PERFORMANCE_DAYS * DAY_MS),
    before: period(rows, first),
  };
}

/** `part` as a share of `whole`, or null when `whole` is 0 (a share of nothing means nothing). */
export const shareOf = (part: number, whole: number): number | null =>
  whole > 0 ? part / whole : null;
