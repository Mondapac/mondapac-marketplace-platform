import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { blockCountDay, type BlockFieldProblem } from '../domain/block-count';
import {
  readShowcaseEvents,
  readShowcaseStatsQuery,
  SHOWCASE_COUNT_RETENTION,
  showcaseIncrementsOf,
  showcaseStatsOf,
  type ShowcaseStats,
} from '../domain/showcase-count';
import type { LiveShowcaseIds } from './ports/live-showcases';
import type { ShowcaseCountRepository } from './ports/showcase-count.repository';

// Showcase counts (showcases phase 5, stats). The storefront reports that a showcase was shown or
// clicked; engagement adds one to that showcase's count of the UTC day. Nothing about the sender
// is read: not the session, a cookie, the address or the browser. An event is counted only when
// storefront says the showcase is live now in the Market, so random ids make no rows; an event
// that is not counted is skipped without a sign.

export interface ShowcaseCountDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly showcaseCounts: ShowcaseCountRepository;
  /** The showcases live now, from storefront's public contract. */
  readonly liveShowcases: LiveShowcaseIds;
  readonly clock: Clock;
}

export type ShowcaseCountFailure = {
  readonly code: 'validation.failed';
  readonly fields: readonly BlockFieldProblem[];
};

export interface RecordShowcaseEventsInput {
  /** The `events` of the request body, unchecked. */
  readonly events: unknown;
  /** `Sec-GPC: 1` on the request: nothing is counted. */
  readonly globalPrivacyControl: boolean;
}

/**
 * Counts the events of one request. The body is checked first (so a malformed body is a 400 with
 * or without Global Privacy Control); with Global Privacy Control nothing is read or counted.
 * Identical events count once. `recorded` is for the route's own log; never part of the answer.
 */
export async function recordShowcaseEvents(
  deps: ShowcaseCountDependencies,
  context: CallContext,
  input: RecordShowcaseEventsInput,
): Promise<Result<{ readonly recorded: boolean }, ShowcaseCountFailure>> {
  const read = readShowcaseEvents(input?.events);
  if (!read.ok) return err({ code: 'validation.failed', fields: read.fields });
  if (input.globalPrivacyControl) return ok({ recorded: false });

  // One storefront read for every showcase of the request (at most 8).
  const live = await deps.liveShowcases.of(context, [
    ...new Set(read.events.map((event) => event.showcaseId)),
  ]);
  const counted = read.events.filter((event) => live.has(event.showcaseId));
  if (counted.length === 0) return ok({ recorded: false });

  const now = deps.clock.now();
  const increments = showcaseIncrementsOf(counted);
  return deps.unitOfWork.run<{ readonly recorded: boolean }, ShowcaseCountFailure>(
    context.market,
    async () => {
      await deps.showcaseCounts.increment(context.market, blockCountDay(now), now, increments);
      return ok({ recorded: true });
    },
  );
}

/** Deletes, for one Market, the daily counts older than 13 months. Safe to run twice. */
export async function purgeExpiredShowcaseCounts(
  deps: Pick<ShowcaseCountDependencies, 'unitOfWork' | 'showcaseCounts' | 'clock'>,
  context: CallContext,
): Promise<Result<{ readonly showcaseCounts: number }, never>> {
  const edge = blockCountDay(deps.clock.now()).subtract(SHOWCASE_COUNT_RETENTION);
  return deps.unitOfWork.run(context.market, async () =>
    ok({ showcaseCounts: await deps.showcaseCounts.purgeBefore(context.market, edge) }),
  );
}

/** The most rows one stats read loads (100 showcases over 92 days is 9,200). */
export const MAX_SHOWCASE_STATS_ROWS = 10_000;

export interface ShowcaseStatsView {
  readonly from: Temporal.PlainDate;
  readonly to: Temporal.PlainDate;
  /** True when the span holds more rows than one read loads; the numbers are then partial. */
  readonly truncated: boolean;
  /** One entry per asked showcase, in the order asked; zeros when it has no count. */
  readonly showcases: readonly ShowcaseStats[];
}

/**
 * An admin reads how often each of up to 100 showcases was shown and clicked, per UTC day, in the
 * caller's Market (rule: `storefront.showcase.read`). Aggregate numbers only. A showcase with no
 * counts, or of another Market, answers zeros: the read does not say whether the showcase exists.
 */
export async function viewShowcaseStats(
  deps: Pick<ShowcaseCountDependencies, 'unitOfWork' | 'showcaseCounts'>,
  context: CallContext,
  input: { readonly query: Readonly<Record<string, unknown>> },
): Promise<Result<ShowcaseStatsView, ShowcaseCountFailure>> {
  const read = readShowcaseStatsQuery(input?.query ?? {});
  if (!read.ok) return err({ code: 'validation.failed', fields: read.fields });
  const { showcaseIds, from, to } = read.query;
  return deps.unitOfWork.run(
    context.market,
    async () => {
      const rows = await deps.showcaseCounts.daily(
        context.market,
        showcaseIds,
        from,
        to,
        MAX_SHOWCASE_STATS_ROWS + 1,
      );
      const truncated = rows.length > MAX_SHOWCASE_STATS_ROWS;
      return ok({
        from,
        to,
        truncated,
        showcases: showcaseStatsOf(
          showcaseIds,
          truncated ? rows.slice(0, MAX_SHOWCASE_STATS_ROWS) : rows,
        ),
      });
    },
    { readOnly: true },
  );
}
