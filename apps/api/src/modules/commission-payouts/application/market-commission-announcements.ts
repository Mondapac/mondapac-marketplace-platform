import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  CommissionAnnouncement,
  CommissionAnnouncementsFailure,
} from '../contracts/commission-announcements.facade';
import { MarketCommissionStarted } from '../domain/audit';
import {
  isWorseForSellers,
  type MarketCommissionVersion,
} from '../domain/market-commission-change';
import {
  announce,
  auditedValue,
  type MarketCommissionDependencies,
} from './market-commission-flow';

// What follows a decision about the Market's commission: the start of a change is recorded once, and
// `notifications` reads here what sellers have to be told. Which value holds never waits for either.

/** How long sellers are told of a cancellation, and of a better value after it started. */
const TOLD_FOR_HOURS = 7 * 24;
/** Decisions read back: far more than can still have to be told. */
const RECENT = 100;

export type AnnouncementDependencies = Pick<
  MarketCommissionDependencies,
  'unitOfWork' | 'versions' | 'policy' | 'preview' | 'audit' | 'outbox' | 'clock'
>;

const isSystem = ({ actor }: CallContext): boolean => actor.kind === 'system';

/** Records every start since the last run: the audit row, and the event that tells the admins. */
export async function recordMarketCommissionStarts(
  deps: AnnouncementDependencies,
  context: CallContext,
): Promise<Result<{ readonly recorded: number }, CommissionAnnouncementsFailure>> {
  if (!isSystem(context)) return err({ code: 'access.denied' });
  const { market } = context;
  const now = deps.clock.now();
  const started = await deps.unitOfWork.run<readonly MarketCommissionVersion[], never>(
    market,
    async () => ok(await deps.versions.startedUnrecorded(market, now)),
    { readOnly: true },
  );
  if (!started.ok) return started;
  let recorded = 0;
  for (const version of started.value) {
    const { id, setting, value, startsAt } = version;
    if (startsAt === null) continue;
    const done = await deps.unitOfWork.run<boolean, never>(market, async () => {
      if (!(await deps.versions.recordStart(market, id, now))) return ok(false);
      await deps.audit.record(
        context,
        MarketCommissionStarted.entry(id, { after: { ...auditedValue(value), setting, startsAt } }),
      );
      await announce(deps, context, version, 'started', now);
      return ok(true);
    });
    if (done.ok && done.value) recorded += 1;
  }
  return ok({ recorded });
}

/** The moment a version has to be told about now, or null. */
function momentOf(
  { startsAt, cancelled }: MarketCommissionVersion,
  worse: boolean,
  now: Temporal.Instant,
): CommissionAnnouncement['moment'] | null {
  if (startsAt === null) return null;
  const recent = (at: Temporal.Instant) =>
    now.epochMilliseconds - at.epochMilliseconds < TOLD_FOR_HOURS * 3_600_000;
  if (cancelled !== null) return worse && recent(cancelled.at) ? 'cancelled' : null;
  const started = startsAt.epochMilliseconds <= now.epochMilliseconds;
  if (!started) return worse ? 'scheduled' : null;
  return !worse && recent(startsAt) ? 'started' : null;
}

export async function dueAnnouncements(
  deps: AnnouncementDependencies,
  context: CallContext,
): Promise<Result<readonly CommissionAnnouncement[], CommissionAnnouncementsFailure>> {
  if (!isSystem(context)) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.settings(market);
  if (settings === null) return ok([]);
  const now = deps.clock.now();
  return deps.unitOfWork.run<readonly CommissionAnnouncement[], CommissionAnnouncementsFailure>(
    market,
    async () => {
      const due: CommissionAnnouncement[] = [];
      for (const version of await deps.versions.history(market, RECENT)) {
        const { id, setting, value, startsAt, supersedesId } = version;
        if (startsAt === null || supersedesId === null) continue;
        const before = await deps.versions.find(market, supersedesId);
        if (before === null) throw new Error('commission-payouts.market-commission-invalid');
        const moment = momentOf(version, isWorseForSellers(setting, before.value, value), now);
        if (moment === null) continue;
        due.push({
          ...{ versionId: id, setting, moment, startsAt },
          ...{ before: before.value, after: value, timeZone: settings.timeZone },
        });
      }
      return ok(due.reverse());
    },
    { readOnly: true },
  );
}

export async function sellersWithOwnRate(
  deps: AnnouncementDependencies,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<Result<ReadonlySet<Id<'Seller'>>, CommissionAnnouncementsFailure>> {
  if (!isSystem(context)) return err({ code: 'access.denied' });
  const asked = new Set(sellerIds);
  return deps.unitOfWork.run<ReadonlySet<Id<'Seller'>>, never>(
    context.market,
    async () =>
      ok(
        new Set((await deps.preview.ownRateSellers(context.market)).filter((id) => asked.has(id))),
      ),
    { readOnly: true },
  );
}
