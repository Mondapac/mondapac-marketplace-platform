import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { InvitePointsProgram } from '../contracts/loyalty-invites.facade';
import { giveInvitePoints, type InviteSide } from '../domain/ledger';
import { keepPoints } from '../domain/points-life';
import { bestReward } from '../domain/program-cost';
import type { LoyaltyDependencies } from './loyalty-dependencies';
import type { LoyaltyFailure } from './loyalty-failure';
import { openProgram, type ProgramPolicy } from './ports/loyalty-policy';
import type { ProgramRepository } from './ports/program.repository';

// Points for an invite (marketing PR 6.7). Promotions decides who earns them and pays for them out of
// the invites' budget; here they are priced and given.

export interface InvitePointsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly programs: Pick<ProgramRepository, 'inForce' | 'name'>;
  readonly policy: ProgramPolicy;
  readonly clock: Clock;
}

/** What the program says now. Nothing of a buyer is read. */
export async function readInvitePoints(
  deps: InvitePointsDependencies,
  context: CallContext,
): Promise<Result<InvitePointsProgram, LoyaltyFailure>> {
  const { market } = context;
  // Thrown when the tax answer cannot be read: promotions then takes it as not known.
  const settings = await openProgram(deps, context);
  return deps.unitOfWork.run<InvitePointsProgram, LoyaltyFailure>(
    market,
    async () => {
      const version = await deps.programs.inForce(market, deps.clock.now());
      const name = (await deps.programs.name(market))?.name ?? null;
      const best = bestReward(version?.rewards ?? []);
      return ok({
        open: settings !== null && version !== null && name !== null,
        name,
        price: best && { points: Number(best.points), amountMinor: best.amountMinor },
      });
    },
    { readOnly: true },
  );
}

export interface InviteGift {
  readonly referralId: Id<'Referral'>;
  readonly side: InviteSide;
  readonly accountId: Id<'Account'>;
  readonly points: number;
}

export type InviteGiftOutcome = 'given' | 'given-before' | 'account-closed';

/**
 * Gives one side its points, usable at once: the friend's order can no longer be returned. They were
 * promised, so they are given also while the program is off. Safe to repeat.
 */
export async function giveForInvite(
  deps: LoyaltyDependencies,
  { market }: CallContext,
  gift: InviteGift,
): Promise<InviteGiftOutcome> {
  const given = await deps.unitOfWork.run<InviteGiftOutcome, never>(market, async () => {
    const now = deps.clock.now();
    const account = await deps.points.lockAccount(market, gift.accountId, { at: now });
    if (account === null) throw new Error('unreachable: the account was just made');
    if (account.closedAt !== null) return ok('account-closed');
    if (await deps.points.hasInvite(market, gift.referralId, gift.side)) return ok('given-before');
    const moved = giveInvitePoints(keepPoints(account, now), gift);
    await deps.points.saveMovement(market, moved.account, moved.entries, now);
    return ok('given');
  });
  if (!given.ok) throw new Error('unreachable: the unit has no failure');
  return given.value;
}
