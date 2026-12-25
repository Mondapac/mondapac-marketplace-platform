import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { ProgramNotice } from '../contracts/loyalty-notice.facade';
import { noticeChanges, type NoticeChange } from '../domain/change-notice';
import type { LoyaltyFailure } from './loyalty-failure';
import type { ProgramPolicy } from './ports/loyalty-policy';
import type { PointsRepository } from './ports/points.repository';
import type { ProgramPeers } from './ports/program-peers';
import type { ProgramRepository } from './ports/program.repository';

/** What the notice of a change needs (marketing plan R20). Reads only. */
export interface ChangeNoticeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly programs: ProgramRepository;
  readonly points: Pick<PointsRepository, 'holders'>;
  readonly peers: Pick<ProgramPeers, 'planNames'>;
  readonly policy: ProgramPolicy;
  readonly clock: Clock;
}

export const MAX_HOLDERS_PAGE = 500;

export async function readPendingNotice(
  deps: ChangeNoticeDependencies,
  context: CallContext,
): Promise<Result<ProgramNotice | null, LoyaltyFailure>> {
  const { market } = context;
  const settings = deps.policy.program(market);
  if (settings === null) return ok(null);
  const read = await deps.unitOfWork.run<Omit<ProgramNotice, 'planNames'> | null, LoyaltyFailure>(
    market,
    async () => {
      const now = deps.clock.now();
      const next = await deps.programs.scheduled(market, now);
      if (next === null || !next.worse) return ok(null);
      const current = await deps.programs.inForce(market, now);
      const name = await deps.programs.name(market);
      if (current === null || name === null) return ok(null);
      return ok({
        version: next.version,
        startsAt: next.effectiveFrom,
        timeZone: settings.timeZone,
        currency: next.currency,
        pointsName: name.name,
        changes: noticeChanges(current, next),
      });
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return read as Result<null, LoyaltyFailure>;
  // Outside the unit: memberships answers in its own.
  const planNames = await deps.peers.planNames(context);
  if (planNames === null) return err({ code: 'loyalty.unavailable' });
  // A plan without members earns nobody points, and its name may not be public yet.
  const hidden = (planId: string) => planNames.get(planId)?.known === false;
  const changes = read.value.changes.flatMap((change): NoticeChange[] => {
    if (change.kind !== 'RATE') return [change];
    if (change.planId !== null && hidden(change.planId)) return [];
    return [{ ...change, otherPlanIds: change.otherPlanIds.filter((id) => !hidden(id)) }];
  });
  if (changes.length === 0) return ok(null);
  return ok({
    ...read.value,
    changes,
    // Also those that only a reward names: buyers see the rewards.
    planNames: new Map([...planNames].map(([id, { name }]): [string, string] => [id, name])),
  });
}

export const isChangePending = (
  { unitOfWork, programs, clock }: ChangeNoticeDependencies,
  { market }: CallContext,
  version: number,
): Promise<Result<boolean, LoyaltyFailure>> =>
  unitOfWork.run<boolean, LoyaltyFailure>(
    market,
    async () => ok((await programs.scheduled(market, clock.now()))?.version === version),
    { readOnly: true },
  );

export const readBuyersWithPoints = (
  { unitOfWork, points }: ChangeNoticeDependencies,
  { market }: CallContext,
  page: { readonly after: Id<'Account'> | null; readonly limit: number },
): Promise<Result<readonly Id<'Account'>[], LoyaltyFailure>> =>
  unitOfWork.run<readonly Id<'Account'>[], LoyaltyFailure>(
    market,
    async () =>
      ok(await points.holders(market, page.after, Math.min(page.limit, MAX_HOLDERS_PAGE))),
    { readOnly: true },
  );
