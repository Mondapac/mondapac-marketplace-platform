import type { Clock, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PointsAccount } from '../domain/ledger';
import { plannedEnd, type PointsLife } from '../domain/points-life';
import type { ProgramSettings } from './ports/loyalty-policy';
import type { ProgramRepository } from './ports/program.repository';
import type { RedemptionRepository } from './ports/redemption.repository';

interface LifeDependencies {
  readonly programs: Pick<ProgramRepository, 'inForce' | 'scheduled'>;
  readonly redemptions: Pick<RedemptionRepository, 'switchState'>;
  readonly clock: Clock;
}

/**
 * How long points last now; null: nothing ends, because no reward is on or a buyer would not be told.
 * Whether an owner could make a reward right now is not asked. `settings`: of the
 * open program, read before the unit (`openProgram`); null: it is closed. Inside a unit.
 */
export async function lifeOf(
  { programs, redemptions, clock }: LifeDependencies,
  market: MarketContext,
  settings: ProgramSettings | null,
): Promise<PointsLife | null> {
  if (settings === null || !settings.lossNoticeOn) return null;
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
