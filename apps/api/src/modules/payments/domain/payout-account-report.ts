import { Temporal } from '@mondapac/shared-kernel';
import { MAX_COOLING_OFF_HOURS } from './payout-change';

// "This wasn't me" for a changed payout account (condition HP-2; design payments.md 4.6 item 4).

/** Who reported: the Seller Owner in the panel, or support for an owner who cannot use the panel. */
export const REPORT_CHANNELS = ['seller-panel', 'support'] as const;
export type ReportChannel = (typeof REPORT_CHANNELS)[number];

/**
 * How an admin settles a report. `owner-confirmed`: only after the owner withdrew it in the panel, and
 * never one that support made, because somebody else may hold the panel. `account-closed`: Stripe
 * closed the account; its payouts stay stopped.
 */
export const REPORT_RESOLUTIONS = ['owner-confirmed', 'account-closed'] as const;
export type ReportResolution = (typeof REPORT_RESOLUTIONS)[number];

export const isReportResolution = (value: unknown): value is ReportResolution =>
  (REPORT_RESOLUTIONS as readonly unknown[]).includes(value);

/** What the admins are told after a report was made. */
export const REPORT_NEWS = ['withdrawn', 'pause-ended', 'pause-ending', 'no-pause'] as const;
export type ReportNews = (typeof REPORT_NEWS)[number];

/** The admins are told this long before the pause at Stripe ends: time to close the account. */
export const PAUSE_ENDING_NOTICE_HOURS = 48;

/**
 * Until when a report keeps Stripe's payouts paused: 14 days from the change, the longest waiting
 * period there is, so money never comes near the 90 days Stripe may keep it.
 */
export const reportPauseEnd = (detectedAt: Temporal.Instant): Temporal.Instant =>
  detectedAt.add(Temporal.Duration.from({ hours: MAX_COOLING_OFF_HOURS }));

/**
 * The report that speaks for a change that has two, the owner's and one of support: an open one before a
 * settled one, and support's before the panel's, because somebody else may hold the panel.
 */
export function governingReport<
  R extends { readonly channel: ReportChannel; readonly resolvedAt: unknown },
>(reports: readonly R[]): R | null {
  const rank = (report: R): number =>
    (report.resolvedAt === null ? 0 : 2) + (report.channel === 'support' ? 0 : 1);
  return [...reports].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}
