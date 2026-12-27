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

/** Every waiting and started version with the latest decisions: a waiting one is never left out. */
async function recentVersions(
  { versions }: AnnouncementDependencies,
  market: CallContext['market'],
): Promise<ReadonlyMap<string, MarketCommissionVersion>> {
  const newestFirst = await versions.history(market, RECENT);
  const found = new Map<string, MarketCommissionVersion>();
  for (const version of [...newestFirst].reverse()) found.set(version.id, version);
  for (const version of await versions.live(market)) found.set(version.id, version);
  return found;
}

/**
 * Whether a version can still have to be told: it waits, or it started or was cancelled lately.
 * Whether it is better or worse for sellers comes after, because that needs the version before it.
 */
function mayBeDue({ startsAt, cancelled }: MarketCommissionVersion, now: Temporal.Instant) {
  if (startsAt === null) return false;
  const told = cancelled === null ? startsAt : cancelled.at;
  return now.epochMilliseconds - told.epochMilliseconds < TOLD_FOR_HOURS * 3_600_000;
}

const hasStarted = ({ startsAt }: MarketCommissionVersion, now: Temporal.Instant): boolean =>
  startsAt !== null && startsAt.epochMilliseconds <= now.epochMilliseconds;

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
      const found = await recentVersions(deps, market);
      const due: CommissionAnnouncement[] = [];
      for (const version of found.values()) {
        const { id, setting, value, startsAt, supersedesId, cancelled } = version;
        if (startsAt === null || supersedesId === null || !mayBeDue(version, now)) continue;
        const before = found.get(supersedesId) ?? (await deps.versions.find(market, supersedesId));
        if (before === null) throw new Error('commission-payouts.market-commission-invalid');
        const isWorse = (other: MarketCommissionVersion) =>
          isWorseForSellers(setting, before.value, other.value);
        // What was decided in place of a cancelled version follows the same one.
        const instead = [...found.values()].find(
          (other) => other.supersedesId === supersedesId && other.cancelled === null,
        );
        let moment: CommissionAnnouncement['moment'];
        if (cancelled !== null) {
          // "It stays as it is" would contradict a newer change that sellers are told of.
          const replaced = instead !== undefined && (isWorse(instead) || hasStarted(instead, now));
          if (!isWorse(version) || replaced) continue;
          moment = 'cancelled';
        } else {
          // Something worse is told before its start, something better after it.
          if (isWorse(version) === hasStarted(version, now)) continue;
          moment = isWorse(version) ? 'scheduled' : 'started';
        }
        due.push({
          ...{ versionId: id, setting, moment, startsAt },
          ...{ before: before.value, after: value, timeZone: settings.timeZone },
        });
      }
      return ok(due);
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
