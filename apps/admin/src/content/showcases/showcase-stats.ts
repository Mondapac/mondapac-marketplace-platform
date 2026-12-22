import { callApi } from '../../api/client.ts';

// The showcase numbers as the admin panel reads them (engagement: admin-showcase-stats.controller.ts,
// showcases phase 5): how often each showcase was shown and clicked per UTC day. The numbers are
// approximate (anyone can send a live showcase's id), so the screens say so and nothing here ranks,
// picks or pays by them.

export const SHOWCASE_STATS_API_PATH = 'engagement/admin/showcase-stats';
/** The route's caps: ids per read and days per span (both included). */
export const MAX_STATS_IDS = 100;
export const MAX_STATS_DAYS = 92;
/** The span of the list's columns, and the spans the edit page offers. */
export const LIST_STATS_DAYS = 30;
export const PERFORMANCE_SPANS = ['7', '30', '90'] as const;
export type PerformanceSpan = (typeof PERFORMANCE_SPANS)[number];

export interface ShowcaseStatsDay {
  readonly day: string;
  readonly impressions: number;
  readonly clicks: number;
  readonly cartAdds: number;
  readonly fallbackImpressions: number;
}
export interface ShowcaseStats {
  readonly showcaseId: string;
  readonly impressions: number;
  readonly clicks: number;
  /** Cards put in the cart from the showcase (once per page visit). */
  readonly cartAdds: number;
  /** Of `impressions`, those drawn from the fallback source. */
  readonly fallbackImpressions: number;
  readonly days: readonly ShowcaseStatsDay[];
}
interface StatsAnswer {
  readonly from: string;
  readonly to: string;
  readonly truncated: boolean;
  readonly showcases: readonly ShowcaseStats[];
}

export interface StatsSpan {
  readonly from: string;
  readonly to: string;
}

/** The last `days` UTC days up to and including today's (the route counts in UTC days). */
export function statsSpan(days: number, now: Date = new Date()): StatsSpan {
  const length = Math.min(Math.max(Math.trunc(days), 1), MAX_STATS_DAYS);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(today - (length - 1) * 86_400_000), to: iso(today) };
}

/** Reads the numbers of up to {@link MAX_STATS_IDS} showcases; null when the read failed. */
export async function readShowcaseStats(
  ids: readonly string[],
  span: StatsSpan,
): Promise<ReadonlyMap<string, ShowcaseStats> | null> {
  if (ids.length === 0) return new Map();
  const params = new URLSearchParams({ ids: ids.join(','), from: span.from, to: span.to });
  const result = await callApi<StatsAnswer>('GET', `${SHOWCASE_STATS_API_PATH}?${params}`);
  if (!result.ok) return null;
  const entries: unknown = result.body.showcases;
  if (!Array.isArray(entries)) return null;
  return new Map((entries as ShowcaseStats[]).map((entry) => [entry.showcaseId, entry] as const));
}

/** Clicks as a share of views, or null when there were no views (a rate of nothing means nothing). */
export function clickRate(stats: { readonly impressions: number; readonly clicks: number }) {
  return stats.impressions > 0 ? stats.clicks / stats.impressions : null;
}

/** The share of views drawn from the fallback source, or null when there were no views. */
export function fallbackRate(stats: {
  readonly impressions: number;
  readonly fallbackImpressions: number;
}) {
  return stats.impressions > 0 ? stats.fallbackImpressions / stats.impressions : null;
}

export type StatsValue = ShowcaseStats | 'loading' | 'failed';
type Reader = (ids: readonly string[], span: StatsSpan) => ReturnType<typeof readShowcaseStats>;

/**
 * The numbers of the showcases a list page draws, in one read per page rather than one per row:
 * each cell asks for its showcase, the asks of one render are sent together (at most
 * {@link MAX_STATS_IDS} per read), and every cell of that showcase is told the answer. A new store
 * (the list read again) reads again.
 */
export function createShowcaseStatsStore(span: StatsSpan, read: Reader = readShowcaseStats) {
  const values = new Map<string, StatsValue>();
  const listeners = new Set<() => void>();
  let queued: string[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const notify = () => {
    for (const listener of listeners) listener();
  };
  async function flush() {
    timer = null;
    const ids = queued;
    queued = [];
    for (let at = 0; at < ids.length; at += MAX_STATS_IDS) {
      const part = ids.slice(at, at + MAX_STATS_IDS);
      const answer = await read(part, span).catch(() => null);
      for (const id of part) {
        values.set(id, answer === null ? 'failed' : (answer.get(id) ?? 'failed'));
      }
      notify();
    }
  }

  return {
    get: (id: string): StatsValue => values.get(id) ?? 'loading',
    want: (id: string) => {
      if (values.has(id)) return;
      values.set(id, 'loading');
      queued.push(id);
      timer ??= setTimeout(() => void flush(), 0);
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type ShowcaseStatsStore = ReturnType<typeof createShowcaseStatsStore>;
