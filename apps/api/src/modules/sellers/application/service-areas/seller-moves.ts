import type { Id } from '@mondapac/shared-kernel';
import {
  normalisePostcode,
  parsePostcodeEntries,
  parsePostcodeEntry,
  type ParsedPostcodes,
} from '../../../../platform/market-config/postcode-entry';
import type { AreaCodeChange, SellerAreaStamp } from '../ports/seller-area-stamps';

/** How many sellers of each list the check and the archive check answer by name. */
export const LISTED_SELLERS = 100;

/** A seller an area change moves (ADR-0060 decision 7), as the admin sees it before saving. */
export interface SellerMove {
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string | null;
  /** `in`: the seller joins the changed area; `out`: the seller leaves it. */
  readonly direction: 'in' | 'out';
  /** For `in` the area the seller leaves, for `out` the one it joins; null for none. */
  readonly otherArea: string | null;
}

/**
 * A seller of the changed area whose postcode is not known yet (not saved since phase 4, address
 * unreadable) or not one an area could hold: it keeps its code, and the admin sees it listed.
 */
export interface UnplacedSeller {
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string | null;
}

export interface SellerMovePlan {
  readonly moves: readonly SellerMove[];
  readonly unplaced: readonly UnplacedSeller[];
  /** The writes the save makes, in seller id order. */
  readonly changes: readonly AreaCodeChange[];
}

/** What the admin is shown: counts, and the first sellers of each list. */
export interface SellerMoveSummary {
  readonly moveCount: number;
  readonly moves: readonly SellerMove[];
  readonly unplacedCount: number;
  readonly unplaced: readonly UnplacedSeller[];
}

/**
 * The code a new area is planned under before the admin's code is known (the form's Check of a new
 * area): no stored code can equal it (codes match `^[a-z0-9][a-z0-9-]*$`), and it never leaves this
 * file, since a seller joining the new area is answered with the area it leaves.
 */
export const NEW_AREA = ' new';

/** One area as it will stand after the change: its code and its storable entries. */
export interface AreaAfter {
  readonly code: string;
  readonly postcodes: readonly string[];
}

/** The parsed postcode, or null for one no entry can hold (the area lookup answers none too). */
function postcodeEntryOf(postcode: string): ParsedPostcodes | null {
  try {
    const entry = parsePostcodeEntry(normalisePostcode(postcode));
    return entry.kind === 'exact'
      ? { intervals: [], exact: new Set([entry.value]) }
      : { intervals: [entry.interval], exact: new Set() };
  } catch {
    return null;
  }
}

function holds(area: ParsedPostcodes, postcode: ParsedPostcodes): boolean {
  return (
    [...postcode.exact].some((value) => area.exact.has(value)) ||
    postcode.intervals.some((one) =>
      area.intervals.some(
        (range) => range.length === one.length && range.low <= one.low && one.high <= range.high,
      ),
    )
  );
}

/**
 * The sellers a change of one area moves (ADR-0060 decision 7): each file with a clear postcode is
 * placed in the areas as they will stand (`after`: every area that is not archived, the changed one
 * with its new entries, or left out when it is archived), and a file moves when that differs from
 * its stored code and either side is the changed area. A file of the changed area with no postcode
 * is unplaced when the change drops postcodes (`dropsPostcodes`): it keeps its code.
 */
export function planSellerMoves(
  stamps: readonly SellerAreaStamp[],
  after: readonly AreaAfter[],
  changed: { readonly code: string; readonly dropsPostcodes: boolean },
): SellerMovePlan {
  const areas = after.map((area) => ({
    code: area.code,
    parsed: parsePostcodeEntries(area.postcodes),
  }));
  const moves: SellerMove[] = [];
  const unplaced: UnplacedSeller[] = [];
  const changes: AreaCodeChange[] = [];
  for (const stamp of stamps) {
    const current = stamp.serviceAreaCode;
    // No postcode yet, or one no entry can hold (so no area could place it): the file keeps its
    // code and is listed, never moved to no area on a guess.
    const postcode =
      stamp.operatingPostcode === null ? null : postcodeEntryOf(stamp.operatingPostcode);
    if (postcode === null) {
      if (changed.dropsPostcodes && current === changed.code) {
        unplaced.push({ sellerId: stamp.sellerId, storeName: stamp.storeName });
      }
      continue;
    }
    const target = areas.find((area) => holds(area.parsed, postcode))?.code ?? null;
    if (target === current) continue;
    const into = target !== null && target === changed.code;
    const outOf = current !== null && current === changed.code;
    if (!into && !outOf) continue;
    moves.push({
      sellerId: stamp.sellerId,
      storeName: stamp.storeName,
      direction: into ? 'in' : 'out',
      otherArea: into ? current : target,
    });
    changes.push({ sellerId: stamp.sellerId, from: current, to: target });
  }
  return { moves, unplaced, changes };
}

export function summaryOf(plan: SellerMovePlan): SellerMoveSummary {
  return {
    moveCount: plan.moves.length,
    moves: plan.moves.slice(0, LISTED_SELLERS),
    unplacedCount: plan.unplaced.length,
    unplaced: plan.unplaced.slice(0, LISTED_SELLERS),
  };
}
