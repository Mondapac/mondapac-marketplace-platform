import type { Clock, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PointsAccount } from '../domain/ledger';
import { plannedEnd, type PointsLife } from '../domain/points-life';
import { isOpen, type ProgramPolicy } from './ports/loyalty-policy';
import type { ProgramRepository } from './ports/program.repository';
import type { RedemptionRepository } from './ports/redemption.repository';

interface LifeDependencies {
  readonly programs: Pick<ProgramRepository, 'inForce' | 'scheduled'>;
  readonly redemptions: Pick<RedemptionRepository, 'switchState'>;
  readonly policy: ProgramPolicy;
  readonly clock: Clock;
}

/**
 * How long points last now; null: nothing ends, because no reward is on or a buyer would not be told.
 * Whether an owner could make a reward right now is not asked. Inside a unit.
 */
export async function lifeOf(
  { policy, programs, redemptions, clock }: LifeDependencies,
  market: MarketContext,
): Promise<PointsLife | null> {
  const settings = policy.program(market);
  if (!isOpen(settings) || !settings.lossNoticeOn) return null;
  if (!(await redemptions.switchState(market)).on) return null;
  const now = clock.now();
  const version = await programs.inForce(market, now);
  if (version === null || !version.rewards.some(({ on }) => on)) return null;
  const next = await programs.scheduled(market, now);
  return {
    timeZone: settings.timeZone,
    months: version.expiryMonths,
    next: next && { months: next.expiryMonths, from: next.effectiveFrom },
  };
}

export const sameEnd = (a: PointsAccount['endsAt'], b: PointsAccount['endsAt']) =>
  a === null || b === null ? a === b : a.equals(b);

/**
 * The end written on the account while it holds; null when the job will take it off. Until the job takes
 * the points it may be over.
 */
export function writtenEnd(
  account: PointsAccount,
  life: PointsLife,
  now: Temporal.Instant,
): PointsAccount['endsAt'] {
  const { endsAt } = account;
  if (endsAt === null) return null;
  return sameEnd(plannedEnd(account, life, now), endsAt) ? endsAt : null;
}
