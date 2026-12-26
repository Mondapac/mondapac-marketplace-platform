import type { HealthBand, SellerHealthRead } from '../health-types.ts';
import { dateFormat, numberFormat } from '../../shared/intl.ts';

/** Scores from here up are Healthy; from `AT_RISK_FROM` up are At risk (domain/seller-health.ts). */
export const HEALTHY_FROM = 67;
export const AT_RISK_FROM = 34;
/** The trend line shows the last 30 days of the 90 the API keeps. */
export const TREND_DAYS = 30;

/** A row of "Needs attention": what is open, and where its button goes. */
export interface AttentionItem {
  readonly id: 'revision' | 'holds' | 'health' | 'suspended';
  readonly tone: 'attention' | 'critical';
  /** Holds only: how many are open. */
  readonly count?: number;
  readonly href: string;
}

export interface AttentionInput {
  readonly sellerId: string;
  readonly access: string;
  /** A business-details revision waits for a decision. */
  readonly revisionWaiting: boolean;
  /** Null: the role cannot see holds, or they could not be read. */
  readonly activeHolds: number | null;
  readonly healthBand: HealthBand | null;
}

const tab = (sellerId: string, id: string): string => `/sellers/${sellerId}?tab=${id}`;

/** The open things for this seller, most urgent first. Each comes only from data the role may read. */
export function attentionOf(input: AttentionInput): readonly AttentionItem[] {
  const items: AttentionItem[] = [];
  if (input.access === 'suspended') {
    items.push({ id: 'suspended', tone: 'critical', href: tab(input.sellerId, 'business') });
  }
  if (input.revisionWaiting) {
    items.push({ id: 'revision', tone: 'attention', href: tab(input.sellerId, 'business') });
  }
  if (input.activeHolds !== null && input.activeHolds > 0) {
    items.push({
      id: 'holds',
      tone: 'attention',
      count: input.activeHolds,
      href: tab(input.sellerId, 'money'),
    });
  }
  if (input.healthBand === 'at-risk' || input.healthBand === 'unhealthy') {
    items.push({
      id: 'health',
      tone: input.healthBand === 'unhealthy' ? 'critical' : 'attention',
      href: '#seller-health',
    });
  }
  return items;
}

/** The last {@link TREND_DAYS} scored points as polyline coordinates in a 300 x 80 box. */
export function trendPoints(
  trend: SellerHealthRead['trend'],
  width = 300,
  height = 80,
): {
  readonly line: string;
  readonly threshold: number;
  readonly first: number;
  readonly last: number;
} | null {
  const days = trend.slice(-TREND_DAYS);
  const scored = days.filter((p) => p.score !== null);
  if (scored.length < 2) return null;
  const step = width / Math.max(days.length - 1, 1);
  const y = (score: number): number => height - (score / 100) * height;
  const line = days
    .map((p, i) => (p.score === null ? null : `${(i * step).toFixed(1)},${y(p.score).toFixed(1)}`))
    .filter((p): p is string => p !== null)
    .join(' ');
  return {
    line,
    threshold: Number(y(HEALTHY_FROM).toFixed(1)),
    first: scored[0]!.score!,
    last: scored[scored.length - 1]!.score!,
  };
}

const DAY_CODES = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
/** A Monday: the seven dates from it give a language its names of the weekdays. */
const MONDAY = Date.UTC(2024, 0, 1);
const DAY_MS = 86_400_000;

/** `MON` and `THU` as "Mon", "Thu" in the page's language; unknown codes are dropped. */
export function weekdaysOf(codes: readonly string[], locale: string): string[] {
  const names = dateFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  return codes.flatMap((code) => {
    const day = DAY_CODES.indexOf(code);
    return day === -1 ? [] : [names.format(MONDAY + day * DAY_MS)];
  });
}

/** Two letters for the avatar: the first letters of the first two words of the store name. */
export function initialsOf(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter((word) => word !== '')
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? '');
  return letters.join('').toUpperCase() || '?';
}

/** Basis points as a percentage without needless zeros: 800 is "8%", 1250 is "12.5%". */
export function percentOfBps(bps: number, locale: string): string {
  return numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);
}
