import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import { POINTS_BUYERS_COUNTED, type PointsFigures } from '../contracts/loyalty-report.facade';
import type { PointsMemberFilter } from '../domain/member-points';
import { END_KNOWN_DAYS } from '../domain/points-life';
import { adminOf } from './caller';
import { liabilityAt } from './liability-flow';
import { NO_FILTER } from './member-list-flow';
import type { MembersDependencies } from './members-dependencies';
import { lifeOf } from './points-life-now';
import { openForRequest } from './ports/loyalty-policy';

// How the points program does, for the card of Analytics > Marketing (marketing plan PR 6.9): the same
// sums as the report page, with how many buyers each is of. No buyer is named.

/** Above this the club is not asked for the levels: the ids of all members go to memberships. */
export const LEVELS_MAX_MEMBERS = 20_000;

export interface PointsWindow {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

export async function pointsFigures(
  deps: MembersDependencies,
  context: CallContext,
  { from, to }: PointsWindow,
): Promise<Result<PointsFigures | null, AccessDenied>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.program(market);
  if (settings === null) return ok(null);
  const { currency } = settings;
  const program = await openForRequest(deps, context);
  const read = await deps.unitOfWork.run<
    Omit<PointsFigures, 'levels'> & { readonly ids: readonly Id<'Account'>[] },
    AccessDenied
  >(
    market,
    async () => {
      const now = deps.clock.now();
      const count = (view: PointsMemberFilter['view']) =>
        deps.members.count(market, { ...NO_FILTER, view });
      const movers = (kind: 'PENDING' | 'SPEND') =>
        deps.members.movers(market, kind, from, to, POINTS_BUYERS_COUNTED);
      const moved = await deps.members.moved(market, from, to);
      const { owed, owedMinor, passed, totals } = await liabilityAt(deps, market, currency, now);
      const ends = (await lifeOf(deps, market, program)) !== null;
      const members = await count('all');
      return ok({
        open: program !== null,
        name: (await deps.programs.name(market))?.name ?? null,
        currency,
        given: { points: moved.given, buyers: await movers('PENDING') },
        used: { points: moved.used, buyers: await movers('SPEND') },
        owed: { points: owed, buyers: await count('usable'), minor: owedMinor, passed },
        pending: { points: totals.pending, buyers: await count('waiting') },
        ending: ends ? { ...(await deps.members.ending(market, now)), days: END_KNOWN_DAYS } : null,
        members,
        ids:
          members > LEVELS_MAX_MEMBERS
            ? []
            : await deps.members.memberIds(market, LEVELS_MAX_MEMBERS),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { ids, ...figures } = read.value;
  // Outside the unit: memberships opens its own.
  const levels = ids.length === 0 ? null : await deps.peers.memberLevels(context, ids);
  return ok({ ...figures, levels });
}
