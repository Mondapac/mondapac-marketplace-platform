import { err, ok, parseMinorUnits, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import { LiabilityAlertSet } from '../domain/audit';
import { moneyOfPoints } from '../domain/program-cost';
import { monthOf } from '../domain/activities';
import { adminOf } from './caller';
import type { MembersDependencies, MembersFailure } from './members-dependencies';
import type { LiabilityAlert } from './ports/corrections.repository';
import type { PointsMoved, PointsTotals } from './ports/member-points.reader';
import { invalid } from './program-flow';

// What the platform owes buyers as points (marketing plan section 10; PR 6.6), from the ledger: an
// account always equals its last entry, which the database checks at every commit. Points that can
// still be sent back are not owed yet and stand apart. Money is what the points give when every buyer
// takes the reward with the most money for them, as in the cost check of the program.

/** The audited program: a Market has one. */
const TARGET = 'points-program';

export interface Liability {
  readonly totals: PointsTotals;
  /** Usable points and those of rewards that are being made. */
  readonly owed: bigint;
  /** Minor units; null while no reward that gives money is in force: the points have no price yet. */
  readonly owedMinor: bigint | null;
  readonly pendingMinor: bigint | null;
  readonly alert: LiabilityAlert;
  /** The amount owed is at the level or above; null when that cannot be said. */
  readonly passed: boolean | null;
}

export interface LiabilityReport extends Liability {
  /** The Market's program is open; off, the numbers are those of before. */
  readonly open: boolean;
  readonly currency: string;
  /** This month so far and the whole one before, in the Market's zone: the first day of each. */
  readonly months: readonly { readonly month: string; readonly moved: PointsMoved }[];
  readonly at: Temporal.Instant;
}

/** What is owed now, for the report and the card of Analytics alike. Inside a unit. */
export async function liabilityAt(
  deps: Pick<MembersDependencies, 'members' | 'corrections' | 'programs'>,
  market: MarketContext,
  currency: string,
  at: Temporal.Instant,
): Promise<Liability> {
  const totals = await deps.members.totals(market);
  const alert = await deps.corrections.alert(market);
  const rewards = (await deps.programs.inForce(market, at))?.rewards ?? [];
  const owed = totals.usable + totals.held;
  const owedMinor = moneyOfPoints(rewards, owed);
  const level = alert.currency === currency ? alert.levelMinor : null;
  return {
    totals,
    owed,
    owedMinor,
    pendingMinor: moneyOfPoints(rewards, totals.pending),
    alert: { ...alert, levelMinor: level },
    passed: level === null || owedMinor === null ? null : owedMinor >= level,
  };
}

export async function viewLiability(
  deps: MembersDependencies,
  context: CallContext,
): Promise<Result<LiabilityReport, MembersFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.program(market);
  if (settings === null) return err({ code: 'loyalty.unavailable' });
  const { currency, timeZone } = settings;
  // Before the unit: `tax` opens one of its own. A fault shows the program as not open.
  const taxConfirmed = await deps.policy.taxConfirmed(context).catch(() => false);
  return deps.unitOfWork.run<LiabilityReport, MembersFailure>(
    market,
    async () => {
      const at = deps.clock.now();
      const start = Temporal.PlainDate.from(monthOf(at, timeZone));
      const instantOf = (day: Temporal.PlainDate) => day.toZonedDateTime(timeZone).toInstant();
      const months = [];
      for (const day of [start, start.subtract({ months: 1 })]) {
        const end = day.add({ months: 1 });
        const moved = await deps.members.moved(market, instantOf(day), instantOf(end));
        months.push({ month: day.toString(), moved });
      }
      return ok({
        open: settings.enabled && taxConfirmed,
        currency,
        ...(await liabilityAt(deps, market, currency, at)),
        months,
        at,
      });
    },
    { readOnly: true },
  );
}

const MAX_LEVEL = 1_000_000_000_00n;

/** Sets from what amount owed the report and the program page warn the admins; null: never. */
export async function setLiabilityAlert(
  deps: MembersDependencies,
  context: CallContext,
  input: { readonly levelMinor?: unknown; readonly expectedVersion?: unknown },
): Promise<Result<LiabilityAlert, MembersFailure>> {
  const adminId = adminOf(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.program(market);
  if (settings === null) return err({ code: 'loyalty.unavailable' });
  const { currency } = settings;
  let levelMinor: bigint | null = null;
  if (input.levelMinor !== null) {
    const parsed = typeof input.levelMinor === 'string' ? parseMinorUnits(input.levelMinor) : null;
    levelMinor = parsed?.ok === true ? parsed.value : null;
    if (levelMinor === null || levelMinor <= 0n || levelMinor > MAX_LEVEL) {
      return invalid([{ path: 'levelMinor', code: 'range' }]);
    }
  }
  const { expectedVersion } = input;
  return deps.unitOfWork.run<LiabilityAlert, MembersFailure>(market, async () => {
    const before = await deps.corrections.alert(market);
    if (before.version !== expectedVersion) return err({ code: 'loyalty.program-changed' });
    if (before.levelMinor === levelMinor && before.currency === currency) return ok(before);
    const next = { version: before.version + 1, currency, levelMinor };
    if (!(await deps.corrections.setAlert(market, next, adminId, deps.clock.now()))) {
      return err({ code: 'loyalty.program-changed' });
    }
    const number = (value: bigint | null) => (value === null ? null : Number(value));
    await deps.audit.record(
      context,
      LiabilityAlertSet.entry(TARGET, {
        before: { levelMinor: number(before.levelMinor) },
        after: { version: next.version, levelMinor: number(levelMinor) },
      }),
    );
    return ok(next);
  });
}
