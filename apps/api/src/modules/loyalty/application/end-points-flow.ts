import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { EndingPoints, EndingPointsPage } from '../contracts/loyalty-ending.facade';
import { endPoints, type PointsAccount } from '../domain/ledger';
import { endOf, plannedEnd, quietSince, type PointsLife } from '../domain/points-life';
import type { LoyaltyFailure } from './loyalty-failure';
import { openProgram, type ProgramPolicy } from './ports/loyalty-policy';
import type { PointsRepository } from './ports/points.repository';
import type { ProgramRepository } from './ports/program.repository';
import type { RedemptionRepository } from './ports/redemption.repository';
import { writtenEnd, lifeOf, sameEnd } from './points-life-now';

// The end of points that nobody used (marketing plan section 10; PR 6.7). An end is written on the
// account some 30 days ahead, which is what the reminders and the buyer's page read, and the points end
// when it has come. Only while a buyer could use them: with the program, the redemption or the mails to
// buyers off nothing ends, what was written is taken off, and later the 30 days start again.

export interface EndPointsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly points: PointsRepository;
  readonly programs: Pick<ProgramRepository, 'inForce' | 'scheduled' | 'name'>;
  readonly redemptions: Pick<RedemptionRepository, 'switchState'>;
  readonly policy: ProgramPolicy;
  readonly clock: Clock;
}

/** Accounts read at a time. */
export const END_POINTS_PAGE = 200;
export const MAX_ENDING_PAGE = 500;

/**
 * Points are taken this long after their last day, which stays the day buyers are told: an order placed
 * on it may be paid, or its event handled, only later.
 */
export const TAKEN_AFTER = { hours: 48 };

/** The accounts of a page that need a change, and where the next page starts; null: this was the last. */
export async function readEndsToWrite(
  deps: EndPointsDependencies,
  context: CallContext,
  after: Id<'Account'> | null,
): Promise<
  Result<
    { readonly accountIds: readonly Id<'Account'>[]; readonly next: Id<'Account'> | null },
    never
  >
> {
  const { market } = context;
  const settings = await openProgram(deps, context);
  return deps.unitOfWork.run(
    market,
    async () => {
      const now = deps.clock.now();
      const life = await lifeOf(deps, market, settings);
      const page = await deps.points.mayEnd(
        market,
        life && quietSince(life, now),
        after,
        END_POINTS_PAGE,
      );
      return ok({
        accountIds: page
          .filter((account) => needsChange(account, life, now))
          .map(({ accountId }) => accountId),
        next: page.length < END_POINTS_PAGE ? null : page.at(-1)!.accountId,
      });
    },
    { readOnly: true },
  );
}

function needsChange(
  account: PointsAccount,
  life: PointsLife | null,
  now: Temporal.Instant,
): boolean {
  const end = life && plannedEnd(account, life, now);
  return !sameEnd(end, account.endsAt) || isDue(end, now);
}

/** Whether the points are to be taken now. */
const isDue = (end: PointsAccount['endsAt'], now: Temporal.Instant): boolean =>
  end !== null && Temporal.Instant.compare(end.add(TAKEN_AFTER), now) <= 0;

/** Writes the end of one account's points, or ends them. Everything is read again under its lock. */
export async function writeEnd(
  deps: EndPointsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<void> {
  const { market } = context;
  const settings = await openProgram(deps, context);
  await deps.unitOfWork.run<void, never>(market, async () => {
    const account = await deps.points.lockAccount(market, accountId, null);
    const now = deps.clock.now();
    if (account === null || account.closedAt !== null) return ok(undefined);
    const life = await lifeOf(deps, market, settings);
    if (!needsChange(account, life, now)) return ok(undefined);
    const end = life && plannedEnd(account, life, now);
    const { account: after, entries } = isDue(end, now)
      ? endPoints(account, now)
      : { account: { ...account, endsAt: end }, entries: [] };
    await deps.points.saveMovement(market, after, entries, now);
    return ok(undefined);
  });
}

function endingOf(
  account: PointsAccount,
  life: PointsLife,
  now: Temporal.Instant,
): EndingPoints | null {
  const endsAt = writtenEnd(account, life, now);
  if (endsAt === null || Temporal.Instant.compare(endsAt, now) <= 0) return null;
  const { accountId, available } = account;
  return { accountId, points: available, endsAt, months: endOf(account.activeAt, life).months };
}

/** The buyers to remind, a page at a time; null: nothing ends now. */
export async function readEndingPoints(
  deps: EndPointsDependencies,
  context: CallContext,
  { after, limit }: { readonly after: Id<'Account'> | null; readonly limit: number },
): Promise<Result<EndingPointsPage | null, LoyaltyFailure>> {
  const { market } = context;
  const settings = await openProgram(deps, context);
  return deps.unitOfWork.run<EndingPointsPage | null, LoyaltyFailure>(
    market,
    async () => {
      const life = await lifeOf(deps, market, settings);
      if (life === null) return ok(null);
      const name = await deps.programs.name(market);
      if (name === null) return err({ code: 'loyalty.unavailable' });
      const size = Math.min(limit, MAX_ENDING_PAGE);
      const page = await deps.points.mayEnd(market, null, after, size);
      const now = deps.clock.now();
      return ok({
        pointsName: name.name,
        timeZone: life.timeZone,
        buyers: page.flatMap((account) => endingOf(account, life, now) ?? []),
        next: page.length < size ? null : page.at(-1)!.accountId,
      });
    },
    { readOnly: true },
  );
}

/** What ends of one buyer, as it is now; null: nothing soon. */
export async function readBuyerEndingPoints(
  deps: EndPointsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<Result<EndingPoints | null, LoyaltyFailure>> {
  const { market } = context;
  const settings = await openProgram(deps, context);
  return deps.unitOfWork.run<EndingPoints | null, LoyaltyFailure>(
    market,
    async () => {
      const life = await lifeOf(deps, market, settings);
      const account = await deps.points.findAccount(market, accountId);
      return ok(life && account && endingOf(account, life, deps.clock.now()));
    },
    { readOnly: true },
  );
}
