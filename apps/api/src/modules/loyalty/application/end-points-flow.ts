import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { EndingPoints, EndingPointsPage } from '../contracts/loyalty-ending.facade';
import { endPoints, type PointsAccount } from '../domain/ledger';
import { endOf, plannedEnd, quietSince, type PointsLife } from '../domain/points-life';
import type { LoyaltyFailure } from './loyalty-failure';
import type { ProgramPolicy } from './ports/loyalty-policy';
import type { PointsRepository } from './ports/points.repository';
import type { ProgramRepository } from './ports/program.repository';
import type { RedemptionRepository } from './ports/redemption.repository';
import { isOpen } from './redeem-flow';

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

/** How long points last now; null: nothing ends. Inside a unit. */
async function lifeOf(
  { policy, programs, redemptions, clock }: EndPointsDependencies,
  market: MarketContext,
): Promise<PointsLife | null> {
  const settings = policy.program(market);
  if (!isOpen(settings) || !settings.lossNoticeOn) return null;
  if (!(await redemptions.switchState(market)).on) return null;
  const now = clock.now();
  const version = await programs.inForce(market, now);
  if (version === null) return null;
  const next = await programs.scheduled(market, now);
  return {
    timeZone: settings.timeZone,
    months: version.expiryMonths,
    next: next && { months: next.expiryMonths, from: next.effectiveFrom },
  };
}

const sameEnd = (a: PointsAccount['endsAt'], b: PointsAccount['endsAt']) =>
  a === null || b === null ? a === b : a.equals(b);

/** The accounts of a page that need a change, and where the next page starts; null: this was the last. */
export function readEndsToWrite(
  deps: EndPointsDependencies,
  { market }: CallContext,
  after: Id<'Account'> | null,
): Promise<
  Result<
    { readonly accountIds: readonly Id<'Account'>[]; readonly next: Id<'Account'> | null },
    never
  >
> {
  return deps.unitOfWork.run(
    market,
    async () => {
      const now = deps.clock.now();
      const life = await lifeOf(deps, market);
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
  now: ReturnType<Clock['now']>,
): boolean {
  const end = life && plannedEnd(account, life, now);
  return !sameEnd(end, account.endsAt) || isOver(end, now);
}

const isOver = (end: PointsAccount['endsAt'], now: ReturnType<Clock['now']>): boolean =>
  end !== null && end.epochMilliseconds <= now.epochMilliseconds;

/** Writes the end of one account's points, or ends them. Everything is read again under its lock. */
export async function writeEnd(
  deps: EndPointsDependencies,
  { market }: CallContext,
  accountId: Id<'Account'>,
): Promise<void> {
  await deps.unitOfWork.run<void, never>(market, async () => {
    const account = await deps.points.lockAccount(market, accountId, null);
    const now = deps.clock.now();
    if (account === null || account.closedAt !== null) return ok(undefined);
    const life = await lifeOf(deps, market);
    if (!needsChange(account, life, now)) return ok(undefined);
    const end = life && plannedEnd(account, life, now);
    const { account: after, entries } = isOver(end, now)
      ? endPoints(account)
      : { account: { ...account, endsAt: end }, entries: [] };
    await deps.points.saveMovement(market, after, entries, now);
    return ok(undefined);
  });
}

function endingOf(
  account: PointsAccount,
  life: PointsLife,
  now: ReturnType<Clock['now']>,
): EndingPoints | null {
  const { accountId, available, endsAt } = account;
  // An end that no longer holds is not announced: the job takes it off or moves it.
  if (endsAt === null || isOver(endsAt, now) || !sameEnd(plannedEnd(account, life, now), endsAt)) {
    return null;
  }
  return { accountId, points: available, endsAt, months: endOf(account.activeAt, life).months };
}

/** The buyers to remind, a page at a time; null: nothing ends now. */
export function readEndingPoints(
  deps: EndPointsDependencies,
  { market }: CallContext,
  { after, limit }: { readonly after: Id<'Account'> | null; readonly limit: number },
): Promise<Result<EndingPointsPage | null, LoyaltyFailure>> {
  return deps.unitOfWork.run<EndingPointsPage | null, LoyaltyFailure>(
    market,
    async () => {
      const life = await lifeOf(deps, market);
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
export function readBuyerEndingPoints(
  deps: EndPointsDependencies,
  { market }: CallContext,
  accountId: Id<'Account'>,
): Promise<Result<EndingPoints | null, LoyaltyFailure>> {
  return deps.unitOfWork.run<EndingPoints | null, LoyaltyFailure>(
    market,
    async () => {
      const life = await lifeOf(deps, market);
      const account = await deps.points.findAccount(market, accountId);
      return ok(life && account && endingOf(account, life, deps.clock.now()));
    },
    { readOnly: true },
  );
}
