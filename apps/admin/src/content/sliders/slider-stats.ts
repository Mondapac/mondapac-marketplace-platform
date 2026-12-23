import { callApi } from '../../api/client.ts';
import {
  MAX_STATS_IDS,
  clickRate,
  statsSpan,
  type StatsSpan,
} from '../showcases/showcase-stats.ts';

// The slider numbers as the admin panel reads them (engagement: admin-slider-stats.controller.ts,
// slider PR 4.1): how often each slide was seen and clicked per UTC day and width class (phone or
// desktop). The numbers are approximate (anyone can send a live slide's id), so the screens say so
// and nothing here ranks, picks or pays by them.

export const SLIDER_STATS_API_PATH = 'engagement/admin/slider-stats';
/** The span of the list's columns, and the spans the Performance tab offers. */
export const LIST_STATS_DAYS = 7;
export const PERFORMANCE_SPANS = ['7', '28', '90'] as const;
export type PerformanceSpan = (typeof PERFORMANCE_SPANS)[number];

export interface SliderCounts {
  readonly impressions: number;
  readonly clicks: number;
}
export interface SliderSlideStats extends SliderCounts {
  readonly slideId: string;
  readonly phone: SliderCounts;
  readonly desktop: SliderCounts;
}
export interface SliderStats extends SliderCounts {
  readonly sliderId: string;
  readonly phone: SliderCounts;
  readonly desktop: SliderCounts;
  /** Most seen first. A slide removed since keeps its numbers here. */
  readonly slides: readonly SliderSlideStats[];
  readonly days: readonly (SliderCounts & { readonly day: string })[];
}
interface StatsAnswer {
  readonly sliders: readonly SliderStats[];
}

export { clickRate, statsSpan, type StatsSpan };

/** Reads the numbers of up to 100 sliders; null when the read failed. */
export async function readSliderStats(
  ids: readonly string[],
  span: StatsSpan,
): Promise<ReadonlyMap<string, SliderStats> | null> {
  if (ids.length === 0) return new Map();
  const params = new URLSearchParams({
    ids: ids.slice(0, MAX_STATS_IDS).join(','),
    from: span.from,
    to: span.to,
  });
  const result = await callApi<StatsAnswer>('GET', `${SLIDER_STATS_API_PATH}?${params}`);
  if (!result.ok) return null;
  const entries: unknown = result.body.sliders;
  if (!Array.isArray(entries)) return null;
  return new Map((entries as SliderStats[]).map((entry) => [entry.sliderId, entry] as const));
}

/** The share of all clicks that went to one slide, or null when nothing was clicked. */
export function clickShare(stats: SliderStats, slideId: string): number | null {
  if (stats.clicks === 0) return null;
  const slide = stats.slides.find((entry) => entry.slideId === slideId);
  return (slide?.clicks ?? 0) / stats.clicks;
}
