import { MIN_COUNT_BASE, ratioBp } from './admin-kpi';

/** Points with how many buyers they are of. */
interface PointsOfBuyers {
  readonly points: bigint;
  readonly buyers: number;
}

/** What loyalty tells of its points program, in the period and now. */
export interface PointsCounts {
  readonly open: boolean;
  readonly name: string | null;
  readonly given: PointsOfBuyers;
  readonly used: PointsOfBuyers;
  readonly owed: PointsOfBuyers & {
    readonly minor: bigint | null;
    readonly passed: boolean | null;
  };
  readonly pending: PointsOfBuyers;
  readonly ending: (PointsOfBuyers & { readonly days: number }) | null;
  readonly members: number;
  readonly levels:
    | readonly {
        readonly programId: string;
        readonly programName: string;
        readonly name: string;
        readonly members: number;
      }[]
    | null;
}

/**
 * How the points program did (marketing plan PR 6.9). `off`: it is closed, has no members and moved no
 * points in the period, so there is no card. The points of 1 to 4 buyers are held back (null).
 */
export type PointsProgram =
  | { readonly status: 'off' }
  | {
      readonly status: 'not-enough-data';
      readonly name: string | null;
      /** False: closed, and no more members are coming. */
      readonly open: boolean;
      /** No member at all; else there are 1 to 4. */
      readonly none: boolean;
      readonly minimum: number;
    }
  | {
      readonly status: 'available';
      /** What buyers call the points; null before they have a name. */
      readonly name: string | null;
      /** False: closed, and these are the figures of before. */
      readonly open: boolean;
      /** In the period. */
      readonly given: bigint | null;
      readonly used: bigint | null;
      /** Basis points; null when either is held back or nothing was given. */
      readonly usedBp: number | null;
      /**
       * Now: points not used yet, those of rewards that are being made too. `amount` is null while no
       * reward in force gives money, `passed` when the warning level cannot be compared. Null when
       * held back.
       */
      readonly owed: {
        readonly points: bigint;
        readonly amount: bigint | null;
        readonly passed: boolean | null;
      } | null;
      /** Now. */
      readonly pending: bigint | null;
      /** Now; null while no points end. */
      readonly ending: {
        readonly days: number;
        readonly members: number;
        readonly points: bigint | null;
      } | null;
      /** Now. */
      readonly members: number;
      /** Now, by plan of the buyers' club; null: not told. */
      readonly levels: PointsCounts['levels'];
      /** Members on no plan; null when the levels are not told, or are of several clubs. */
      readonly withoutLevel: number | null;
    };

const heldBack = ({ points, buyers }: PointsOfBuyers): bigint | null => {
  if (buyers >= MIN_COUNT_BASE || (buyers === 0 && points === 0n)) return points;
  return null;
};

export function pointsProgramOf(counts: PointsCounts | null): PointsProgram {
  if (counts === null) return { status: 'off' };
  const { open, name, members, levels, ending } = counts;
  if (!open && members === 0 && counts.given.buyers === 0 && counts.used.buyers === 0) {
    return { status: 'off' };
  }
  if (members < MIN_COUNT_BASE) {
    return { status: 'not-enough-data', name, open, none: members === 0, minimum: MIN_COUNT_BASE };
  }
  const given = heldBack(counts.given);
  // Points that went back in the period may be of rewards of an earlier one: then nobody used any on balance.
  const spent = counts.used.buyers === 0 ? 0n : heldBack(counts.used);
  const used = spent !== null && spent < 0n ? 0n : spent;
  const owed = heldBack(counts.owed);
  // Of the buyers with usable points, those whose points do not end: the difference would tell theirs.
  const lasting = ending === null ? 0 : counts.owed.buyers - ending.buyers;
  const endingPoints =
    ending === null || (lasting > 0 && lasting < MIN_COUNT_BASE) ? null : heldBack(ending);
  const clubs = new Set(levels?.map(({ programId }) => programId));
  return {
    status: 'available',
    name,
    open,
    given,
    used,
    usedBp: given === null || used === null ? null : ratioBp(used, given),
    owed:
      owed === null
        ? null
        : { points: owed, amount: counts.owed.minor, passed: counts.owed.passed },
    pending: heldBack(counts.pending),
    ending: ending && { days: ending.days, members: ending.buyers, points: endingPoints },
    members,
    levels,
    withoutLevel:
      levels === null || clubs.size !== 1
        ? null
        : Math.max(
            0,
            levels.reduce((rest, level) => rest - level.members, members),
          ),
  };
}
