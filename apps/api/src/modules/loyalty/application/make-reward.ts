import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { givePointsBack } from '../domain/ledger';
import type { PointsAccount } from '../domain/ledger';
import {
  beginTry,
  doneWith,
  endedWithBuyer,
  returned,
  tryLater,
  type Redemption,
  type RedemptionRefusal,
} from '../domain/redemption';
import { openProgram } from './ports/loyalty-policy';
import type { MakeRewardDependencies } from './redemption-dependencies';
import { reasonOf } from './run-tally';

// Makes the reward of a redemption, or gives its points back (marketing PR 6.3), as the system: right
// after the points were taken, and again by a job while there is no clear answer. Three rules keep a
// buyer from having both or neither:
//
// 1. The owner of the reward makes it once per redemption, whatever is asked again.
// 2. Until the reward was asked for (`sentAt`), loyalty itself can give the points back. From then on
//    only the owner can say that there is no reward: a fault or a silence is tried again.
// 3. A refusal counts only from the last try that began. An earlier one may still have been at work
//    while the later one got its reward.

const logger = new Logger('LoyaltyMakeReward');

/** What must be left of a try for its owner to answer in. */
const OWNER_TIME = { seconds: 30 };

export type MakeOutcome =
  /** Not there, settled before, or another try is at work. */
  | 'nothing-to-do'
  | 'done'
  | 'returned'
  | 'ended'
  /** No clear answer yet: the job tries again. */
  | 'waiting';

interface Locked {
  readonly account: PointsAccount;
  readonly redemption: Redemption;
  readonly now: Temporal.Instant;
}

/** Works on one redemption under the lock of its buyer's account. Null when it is not there. */
async function locked<T>(
  deps: MakeRewardDependencies,
  market: MarketContext,
  id: Redemption['id'],
  work: (held: Locked) => Promise<T>,
): Promise<T | null> {
  const result: Result<T | null, never> = await deps.unitOfWork.run<T | null, never>(
    market,
    async () => {
      // Read once without the lock, to know whose account to lock; then again under it.
      const seen = await deps.redemptions.find(market, id);
      if (seen === null) return ok(null);
      const account = await deps.points.lockAccount(market, seen.accountId, null);
      const redemption = await deps.redemptions.find(market, id);
      if (account === null || redemption === null) {
        throw new Error('loyalty: a redemption without an account');
      }
      return ok(await work({ account, redemption, now: deps.clock.now() }));
    },
  );
  if (!result.ok) throw new Error('unreachable: the unit has no failure');
  return result.value;
}

/** Gives the points back, in the open unit. */
async function giveBack(
  deps: MakeRewardDependencies,
  market: MarketContext,
  { account, redemption, now }: Locked,
  refusal: RedemptionRefusal,
): Promise<'returned'> {
  const movement = givePointsBack(account, redemption);
  await deps.redemptions.save(market, returned(redemption, refusal, now));
  await deps.points.saveMovement(market, movement.account, movement.entries, now);
  return 'returned';
}

/**
 * Nothing is asked of any owner: the program is off (`open`, read before the unit), or an admin stopped
 * it. In the open unit.
 */
export async function isStopped(
  deps: MakeRewardDependencies,
  market: MarketContext,
  open: boolean,
): Promise<boolean> {
  return !open || !(await deps.redemptions.switchState(market)).on;
}

/** Starts a try: the redemption of this try, or what became of it instead. */
function begin(
  deps: MakeRewardDependencies,
  market: MarketContext,
  id: Redemption['id'],
  open: boolean,
): Promise<Redemption | MakeOutcome | null> {
  return locked<Redemption | MakeOutcome>(deps, market, id, async (held) => {
    const { account, redemption, now } = held;
    const { state, checkAt } = redemption;
    if (state !== 'HELD' || checkAt === null) return 'nothing-to-do';
    if (checkAt.epochMilliseconds > now.epochMilliseconds) return 'nothing-to-do';
    // Left by a version of the code that did not know redemptions when it erased the buyer.
    if (account.closedAt !== null) {
      await deps.redemptions.save(market, endedWithBuyer(redemption, now));
      return 'ended';
    }
    const begun = beginTry(redemption, now);
    if (await isStopped(deps, market, open)) {
      if (redemption.sentAt === null) return giveBack(deps, market, held, 'STOPPED');
      // It may have been made: only its owner knows, and nobody asks while everything is stopped.
      await deps.redemptions.save(market, tryLater(begun, now));
      return 'waiting';
    }
    await deps.redemptions.save(market, begun);
    return begun;
  });
}

/** Whether `redemption`, as read now, is still the try that began as `mine`. */
const isStill = (redemption: Redemption, mine: Redemption): boolean =>
  redemption.state === 'HELD' && redemption.attempts === mine.attempts;

export async function makeReward(
  deps: MakeRewardDependencies,
  context: CallContext,
  id: Redemption['id'],
): Promise<MakeOutcome> {
  const { market } = context;
  const log = (level: 'log' | 'warn' | 'error', msg: string, code?: string) =>
    logger[level]({
      msg,
      redemptionId: id,
      ...(code === undefined ? {} : { code }),
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
  // Throws when the tax answer cannot be read: nothing was begun, and it is tried again.
  const open = (await openProgram(deps, context)) !== null;
  const mine = await begin(deps, market, id, open);
  if (mine === null) return 'nothing-to-do';
  if (typeof mine === 'string') return mine;

  /** Settles this try, unless another one took over since. */
  const settle = async (work: (held: Locked) => Promise<MakeOutcome>): Promise<MakeOutcome> =>
    (await locked<MakeOutcome>(deps, market, id, (held) =>
      isStill(held.redemption, mine) ? work(held) : Promise.resolve('nothing-to-do'),
    )) ?? 'nothing-to-do';
  const refuse = (refusal: RedemptionRefusal, code: string) => {
    log('log', 'loyalty.reward-refused', code);
    return settle((held) => giveBack(deps, market, held, refusal));
  };
  const later = (code: string) => {
    log('warn', 'loyalty.reward-waits', code);
    return settle(async ({ redemption, now }) => {
      await deps.redemptions.save(market, tryLater(redemption, now));
      return 'waiting';
    });
  };

  const { benefit, accountId, currency } = mine;
  const maker = deps.makers.of(benefit.kind);
  if (mine.sentAt === null) {
    if (maker === null) return refuse('NOT_AVAILABLE', 'no-maker');
    const objection = await deps.checks.objection(context, accountId).catch((error: unknown) => {
      log('warn', 'loyalty.buyer-checks-failed', reasonOf(error));
      return undefined;
    });
    if (objection === undefined) return later('buyer-checks');
    if (objection !== null) return refuse(objection.refusal, objection.code);
    // Written before the owner is asked: a crash after this line is never taken for "not made".
    const sent = await settle(async (held) => {
      if (await isStopped(deps, market, open)) return giveBack(deps, market, held, 'STOPPED');
      await deps.redemptions.save(market, { ...held.redemption, sentAt: held.now });
      return 'waiting';
    });
    if (sent !== 'waiting') return sent;
  }
  if (maker === null) return later('no-maker');
  // Too late: another try may start while the owner is at work, and could give the points back.
  const askBefore = mine.checkAt!.subtract(OWNER_TIME);
  if (askBefore.epochMilliseconds <= deps.clock.now().epochMilliseconds) return 'waiting';

  const requestedAt = mine.createdAt;
  const made = await maker
    .make(context, { redemptionId: id, accountId, currency, benefit, requestedAt })
    .catch((error: unknown) => ({
      ok: false as const,
      error: { retry: true, code: reasonOf(error) },
    }));
  if (!made.ok) {
    return made.error.retry ? later(made.error.code) : refuse('NOT_AVAILABLE', made.error.code);
  }
  const { madeId } = made.value;
  const outcome = await locked<MakeOutcome>(deps, market, id, async ({ redemption, now }) => {
    if (redemption.state === 'HELD') {
      await deps.redemptions.save(market, doneWith(redemption, madeId, now));
      return 'done';
    }
    // Its owner broke the promise of `RewardMaker.make`: the buyer has the reward and the points.
    if (redemption.state === 'RETURNED') log('error', 'loyalty.reward-made-after-return');
    if (redemption.state !== 'ENDED') return 'nothing-to-do';
    // Erased while the owner was at work: the reward stays with an account nobody can use.
    log('warn', 'loyalty.reward-made-after-erasure');
    return 'ended';
  });
  return outcome ?? 'nothing-to-do';
}
