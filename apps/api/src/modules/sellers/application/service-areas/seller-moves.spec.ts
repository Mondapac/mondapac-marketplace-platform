import type { Id } from '@mondapac/shared-kernel';
import type { SellerAreaStamp } from '../ports/seller-area-stamps';
import { NEW_AREA, planSellerMoves, summaryOf } from './seller-moves';

const stamp = (
  id: string,
  operatingPostcode: string | null,
  serviceAreaCode: string | null,
): SellerAreaStamp => ({
  sellerId: id as Id<'Seller'>,
  operatingPostcode,
  serviceAreaCode,
  storeName: `Store ${id}`,
});

describe('planSellerMoves (ADR-0060 decision 7)', () => {
  it('moves only sellers whose area changes to or from the changed one', () => {
    const plan = planSellerMoves(
      [
        stamp('a', '4000', 'north'), // stays
        stamp('b', '4001', 'north'), // leaves north for south
        stamp('c', '4100', 'south'), // joins north from south
        stamp('d', '4200', 'east'), // neither side is north: untouched
        stamp('e', '4999', 'north'), // leaves north for no area
      ],
      [
        { code: 'north', postcodes: ['4000', '4100'] },
        { code: 'south', postcodes: ['4001'] },
      ],
      { code: 'north', dropsPostcodes: true },
    );
    expect(plan.changes).toEqual([
      { sellerId: 'b', from: 'north', to: 'south' },
      { sellerId: 'c', from: 'south', to: 'north' },
      { sellerId: 'e', from: 'north', to: null },
    ]);
    expect(plan.moves.map((move) => [move.sellerId, move.direction, move.otherArea])).toEqual([
      ['b', 'out', 'south'],
      ['c', 'in', 'south'],
      ['e', 'out', null],
    ]);
    expect(plan.unplaced).toEqual([]);
  });

  it('lists, never moves, a seller of the changed area with no postcode or one no area can hold', () => {
    const plan = planSellerMoves(
      [
        stamp('a', null, 'north'),
        stamp('b', '40-01', 'north'), // malformed: a hyphen is a range with uneven ends
        stamp('c', null, 'south'), // another area: not listed
      ],
      [{ code: 'north', postcodes: ['4000'] }],
      { code: 'north', dropsPostcodes: true },
    );
    expect(plan.changes).toEqual([]);
    expect(plan.unplaced.map((seller) => seller.sellerId)).toEqual(['a', 'b']);

    const growing = planSellerMoves(
      [stamp('a', null, 'north')],
      [{ code: 'north', postcodes: ['4000', '4001'] }],
      { code: 'north', dropsPostcodes: false },
    );
    expect(growing.unplaced).toEqual([]);
  });

  it('plans a new area under a code no seller holds, and never answers that code', () => {
    const plan = planSellerMoves(
      [stamp('a', '4000', 'north'), stamp('b', '4001', null)],
      [
        { code: 'north', postcodes: ['4002'] },
        { code: NEW_AREA, postcodes: ['4000-4001'] },
      ],
      { code: NEW_AREA, dropsPostcodes: false },
    );
    const summary = summaryOf(plan);
    expect(summary.moveCount).toBe(2);
    expect(summary.moves.map((move) => [move.direction, move.otherArea])).toEqual([
      ['in', 'north'],
      ['in', null],
    ]);
    expect(JSON.stringify(summary)).not.toContain(NEW_AREA);
  });
});
