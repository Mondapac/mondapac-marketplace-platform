import { MapGeography } from './seller-map-geography';
import {
  mergedGroups,
  moneyOfScope,
  type MoneyFigure,
  type MoneyRule,
  type SellerMoney,
} from './seller-map-money';
import {
  COUNTRY,
  groupKey,
  NOT_ON_MAP,
  NOWHERE,
  OUTSIDE,
  rowKindOf,
  type MapScope,
  type PlacedSeller,
} from './seller-map-places';
import { countPostcodes, countScope, type SellerCounts } from './seller-map-totals';

/** A small generator with a fixed seed, so a failure can be run again. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
}

/**
 * An invented country: regions N (0xxx), S (1xxx) and W (2xxx), nothing in 9xxx. Area `river` spans N
 * and S. Postcodes ending in 99 have no shape. Councils only where asked for.
 */
const AREAS: Readonly<Record<string, readonly [number, number][]>> = {
  river: [
    [900, 999],
    [1000, 1099],
  ],
  hill: [[1500, 1699]],
};
const inArea = (postcode: string) =>
  Object.entries(AREAS).find(([, ranges]) =>
    ranges.some(([from, to]) => Number(postcode) >= from && Number(postcode) <= to),
  )?.[0] ?? null;

function geographyOf({ regions = true, councils = true } = {}): MapGeography {
  const postcodes = new Map<string, { centre: [number, number]; council: string | null }>();
  for (let n = 0; n < 2500; n += 1) {
    if (n % 100 === 99) continue;
    postcodes.set(String(n).padStart(4, '0'), {
      centre: [100 + n / 100, -n / 100],
      // Every seventh is in no council, as a national park may be.
      council: councils && n % 7 !== 0 ? `c-${Math.floor(n / 25)}` : null,
    });
  }
  return new MapGeography({
    regionCodes: regions ? ['N', 'S', 'W'] : [],
    regionOf: (postcode) => (regions ? ({ 0: 'N', 1: 'S', 2: 'W' }[postcode[0]!] ?? null) : null),
    areaCodes: ['river', 'hill'],
    areaOf: inArea,
    councils,
    postcodes,
  });
}

interface World {
  readonly geography: MapGeography;
  readonly placed: readonly PlacedSeller[];
  readonly orders: ReadonlyMap<string, number>;
  readonly money: readonly SellerMoney[];
}

function worldOf(count: number, options: Parameters<typeof geographyOf>[0], seed: number): World {
  const next = random(seed);
  const geography = geographyOf(options);
  const orders = new Map<string, number>();
  const placed: PlacedSeller[] = [];
  const money: SellerMoney[] = [];
  for (let n = 0; n < count; n += 1) {
    const sellerId = `s${n}`;
    const kind = next(20);
    const postcode =
      kind === 0
        ? null
        : kind === 1
          ? `9${String(next(1000)).padStart(3, '0')}`
          : kind === 2
            ? `${String(next(25)).padStart(2, '0')}99`
            : String(next(2500)).padStart(4, '0');
    const standing = (['approved', 'approved', 'approved', 'waiting', 'suspended'] as const)[
      next(5)
    ]!;
    const paid = standing === 'waiting' ? 0 : Math.max(0, next(6) - 2);
    if (paid > 0) orders.set(sellerId, paid);
    const place = geography.placeOf(postcode);
    placed.push({
      ...place,
      sellerId,
      standing,
      selling: paid > 0 && standing === 'approved',
      postcode,
      counted: next(4) > 0,
    });
    money.push({
      place,
      amount: BigInt(paid * (1 + next(9_000))),
      sold: paid > 0,
      selling: paid > 0 && standing === 'approved',
    });
  }
  return { geography, placed, orders, money };
}

const COUNTS = ['approved', 'selling', 'notSelling', 'waiting', 'suspended', 'orders'] as const;
const add = (parts: readonly SellerCounts[]) =>
  Object.fromEntries(
    COUNTS.map((key) => [key, parts.reduce((sum, part) => sum + (part[key] ?? 0), 0)]),
  );
const plain = (counts: SellerCounts) => Object.fromEntries(COUNTS.map((k) => [k, counts[k]]));
const amountOf = (figure: MoneyFigure | undefined): bigint =>
  figure?.status === 'shown' ? figure.amount : 0n;

const EVERYTHING: MoneyRule = { everyAmount: true, mayKnowWhoSells: true };
const GROUPS_ONLY: MoneyRule = { everyAmount: false, mayKnowWhoSells: true };

/** Every scope one can open below `scope`, with the group of the level above that it is. */
function scopesBelow(geography: MapGeography, scope: MapScope): [string, MapScope][] {
  if (scope.area !== null) return [];
  return geography
    .groupsOf(scope)
    .map(({ code }) => [
      groupKey(code),
      scope.region === null && geography.levels.regions
        ? { region: code, area: null }
        : { region: scope.region, area: code },
    ]);
}

describe('the sums of the seller map (ADR-0074 decision 1)', () => {
  it.each([
    ['with regions and councils', {}],
    ['while no council is known (Australia until the boundaries are in)', { councils: false }],
    ['without regions', { regions: false }],
    ['without regions or councils', { regions: false, councils: false }],
  ])('add up on every level for 5,000 sellers %s', (_name, options) => {
    const { geography, placed, orders, money } = worldOf(5000, options, 7);
    const { levels } = geography;
    let opened = 0;
    const check = (scope: MapScope) => {
      opened += 1;
      const counts = countScope(placed, scope, levels, orders);
      const sums = moneyOfScope(money, scope, levels, EVERYTHING);
      expect(add([...counts.groups.values()])).toEqual(plain(counts.total));
      expect([...sums.groups.values()].reduce((sum, f) => sum + amountOf(f), 0n)).toBe(
        amountOf(sums.total),
      );
      for (const [group, below] of scopesBelow(geography, scope)) {
        const own = countScope(placed, below, levels, orders);
        // The total of the opened group is its row one level up: opening moves nobody.
        expect(own.total).toEqual(counts.groups.get(group) ?? counts.none);
        expect(moneyOfScope(money, below, levels, EVERYTHING).total).toEqual(
          sums.groups.get(group) ?? sums.noMoney,
        );
        check(below);
      }
      if (scope.area !== null) {
        // Postcodes, the last level: with the sellers who have no circle they are the area.
        const circles = countPostcodes(placed, scope, orders);
        const rest = counts.groups.get(NOT_ON_MAP) ?? counts.none;
        expect(add([...circles.values(), rest])).toEqual(plain(counts.total));
        expect(counts.withoutCircle).toBe(rest.approved + rest.waiting + rest.suspended);
      }
    };
    check(COUNTRY);
    expect(opened).toBe(levels.regions ? 7 : 3);
    const counted = placed.filter((seller) => seller.counted);
    const { total } = countScope(placed, COUNTRY, levels, orders);
    expect(total.approved + total.waiting + total.suspended).toBe(counted.length);
  });

  const { geography } = worldOf(0, {}, 1);
  const seller = (postcode: string | null): PlacedSeller => ({
    ...geography.placeOf(postcode),
    sellerId: postcode ?? 'none',
    standing: 'approved',
    selling: false,
    postcode,
    counted: true,
  });
  const groupsAt = (scope: MapScope, postcode: string | null) => [
    ...countScope([seller(postcode)], scope, geography.levels, null).groups.keys(),
  ];

  it('counts a PO box in its region and area, and in the remainder of that area only', () => {
    expect(groupsAt(COUNTRY, '1599')).toEqual([groupKey('S')]);
    expect(groupsAt({ region: 'S', area: null }, '1599')).toEqual([groupKey('hill')]);
    expect(groupsAt({ region: 'S', area: 'hill' }, '1599')).toEqual([NOT_ON_MAP]);
    // Outside every area it is the region's remainder, not "Outside service areas".
    expect(groupsAt({ region: 'S', area: null }, '1899')).toEqual([NOT_ON_MAP]);
    expect(groupsAt({ region: 'S', area: null }, '1801')).toEqual([OUTSIDE]);
  });

  it('leaves no postcode and one in no region to the country remainder', () => {
    expect(groupsAt(COUNTRY, null)).toEqual([NOT_ON_MAP]);
    expect(groupsAt(COUNTRY, '9123')).toEqual([NOT_ON_MAP]);
  });

  it('opens an area that spans two regions within one, with its sellers only', () => {
    const both = [seller('0950'), seller('1050'), seller('1051')];
    const river = (region: string) =>
      countScope(both, { region, area: 'river' }, geography.levels, null).total.approved;
    expect([river('N'), river('S')]).toEqual([1, 2]);
  });

  it('knows its scopes: a region, an area only within a region, nothing invented', () => {
    expect(geography.has(COUNTRY)).toBe(true);
    expect(geography.has({ region: 'S', area: 'hill' })).toBe(true);
    expect(geography.has({ region: null, area: 'hill' })).toBe(false);
    expect(geography.has({ region: 'X', area: null })).toBe(false);
    expect(geography.has({ region: 'S', area: 'nowhere' })).toBe(false);
    expect(geographyOf({ regions: false }).has({ region: null, area: 'hill' })).toBe(true);
  });
});

describe('the counts', () => {
  const { geography } = worldOf(0, {}, 1);
  const sellers = (approved: number, counted = true): PlacedSeller[] =>
    Array.from({ length: approved }, (_unused, n) => ({
      ...geography.placeOf('1500'),
      sellerId: `a${n}`,
      standing: 'approved',
      selling: false,
      postcode: '1500',
      counted,
    }));
  const total = (placed: PlacedSeller[], orders: ReadonlyMap<string, number> | null) =>
    countScope(
      placed.map((one) => ({ ...one, selling: (orders?.get(one.sellerId) ?? 0) > 0 })),
      COUNTRY,
      geography.levels,
      orders,
    ).total;

  it('gives a rate from ten approved sellers', () => {
    const orders = new Map([['a0', 3]]);
    expect(total(sellers(9), orders).sellingRateBp).toBeNull();
    expect(total(sellers(10), orders)).toMatchObject({
      selling: 1,
      orders: 3,
      sellingRateBp: 1000,
    });
  });

  it('never says "not selling" when the orders are not known', () => {
    expect(total(sellers(12), null)).toMatchObject({
      approved: 12,
      selling: null,
      notSelling: null,
      orders: null,
      sellingRateBp: null,
    });
  });

  it('keeps a postcode whose sellers all fail the filter, for its money', () => {
    const circles = countPostcodes(sellers(2, false), { region: 'S', area: 'hill' }, null);
    expect(circles.get('1500')?.approved).toBe(0);
  });
});

describe('the small-group rule of money (ADR-0074 decision 7.1)', () => {
  const { geography } = worldOf(0, {}, 1);
  const { levels } = geography;

  /** `selling` sellers with a sale of 100 each, and others with none. */
  const group = (postcode: string | null, selling: number, quiet = 0): SellerMoney[] => {
    const place = postcode === null ? NOWHERE : geography.placeOf(postcode);
    return [
      ...Array.from({ length: selling }, () => ({
        place,
        amount: 100n,
        sold: true,
        selling: true,
      })),
      ...Array.from({ length: quiet }, () => ({ place, amount: 0n, sold: false, selling: false })),
    ];
  };
  const suspended = (postcode: string): SellerMoney => ({
    place: geography.placeOf(postcode),
    amount: 700n,
    sold: true,
    selling: false,
  });
  const at = (sellers: SellerMoney[], scope: MapScope, rule = GROUPS_ONLY) => {
    const { total, groups, otherAreas } = moneyOfScope(sellers, scope, levels, rule);
    return { total, groups: Object.fromEntries(groups), otherAreas };
  };
  const shown = (amount: bigint) => ({ status: 'shown', amount });
  const MERGED = { status: 'merged' };
  const WITHHELD = { status: 'withheld' };
  const [N, S, W] = [groupKey('N'), groupKey('S'), groupKey('W')];

  it('shows a group of five selling sellers and hides nothing beside it', () => {
    expect(at([...group('0100', 5), ...group('1100', 6)], COUNTRY)).toEqual({
      total: shown(1100n),
      groups: { [N]: shown(500n), [S]: shown(600n) },
      otherAreas: null,
    });
  });

  it('withholds the headline and every row of fewer than five', () => {
    expect(at([...group('0100', 2), ...group('1100', 2)], COUNTRY)).toEqual({
      total: WITHHELD,
      groups: { [N]: WITHHELD, [S]: WITHHELD },
      otherAreas: null,
    });
  });

  it('merges small groups, the special rows too, when they hold five together', () => {
    const sellers = [
      ...group('1500', 8),
      ...group('1050', 2),
      ...group('1801', 2), // outside every area
      ...group('1899', 1), // no shape and no area
    ];
    expect(at(sellers, { region: 'S', area: null })).toEqual({
      total: shown(1300n),
      groups: {
        [groupKey('hill')]: shown(800n),
        [groupKey('river')]: MERGED,
        [OUTSIDE]: MERGED,
        [NOT_ON_MAP]: MERGED,
      },
      otherAreas: 500n,
    });
  });

  it('pulls in the next smallest until the row holds five', () => {
    const sellers = [...group('0100', 1), ...group('1100', 6), ...group('2100', 9)];
    expect(at(sellers, COUNTRY)).toEqual({
      total: shown(1600n),
      groups: { [N]: MERGED, [S]: MERGED, [W]: shown(900n) },
      otherAreas: 700n,
    });
  });

  it('merges the sellers without a postcode like any small group', () => {
    const sellers = [...group(null, 1), ...group('1100', 5), ...group('2100', 9)];
    expect(at(sellers, COUNTRY).groups).toEqual({
      [NOT_ON_MAP]: MERGED,
      [S]: MERGED,
      [W]: shown(900n),
    });
  });

  it('merges councils and the row outside them the same way', () => {
    const councils = [
      ...group('1501', 6), // c-60
      ...group('1527', 3), // c-61
      ...group('1505', 2), // in no council
    ];
    const answer = at([...councils, ...group('2100', 9)], { region: 'S', area: 'hill' });
    expect(answer).toEqual({
      total: shown(1100n),
      groups: { [groupKey('c-60')]: shown(600n), [groupKey('c-61')]: MERGED, [OUTSIDE]: MERGED },
      otherAreas: 500n,
    });
  });

  it('breaks a tie by the fixed code, in any order of the sellers', () => {
    const sellers = [...group('0100', 2), ...group('1100', 7), ...group('2100', 7)];
    const expected = { [N]: MERGED, [S]: MERGED, [W]: shown(700n) };
    expect(at(sellers, COUNTRY).groups).toEqual(expected);
    expect(at([...sellers].reverse(), COUNTRY).groups).toEqual(expected);
  });

  it('gives a group merged above no money at any level below, however big it is', () => {
    // N has 1, so S (6) joins it: S minus nothing else would give N away.
    const sellers = [...group('0100', 1), ...group('1500', 6), ...group('2100', 9)];
    for (const scope of [
      { region: 'S', area: null },
      { region: 'S', area: 'hill' },
    ]) {
      const { total, groups, otherAreas } = at(sellers, scope);
      expect(total).toEqual(WITHHELD);
      expect(Object.values(groups)).toEqual([WITHHELD]);
      expect(otherAreas).toBeNull();
    }
    expect(at(sellers, { region: 'W', area: null }).total).toEqual(shown(900n));
  });

  it('gives an area merged within its region no money when opened', () => {
    const sellers = [...group('1050', 1), ...group('1500', 6), ...group('1801', 9)];
    expect(at(sellers, { region: 'S', area: null }).groups).toEqual({
      [groupKey('river')]: MERGED,
      [groupKey('hill')]: MERGED,
      [OUTSIDE]: shown(900n),
    });
    expect(at(sellers, { region: 'S', area: 'hill' }).total).toEqual(WITHHELD);
  });

  it('does not count a suspended seller towards the five, and never shows its sales alone', () => {
    const sellers = [suspended('0100'), ...group('1100', 5), ...group('2100', 9)];
    expect(at(sellers, COUNTRY)).toEqual({
      total: shown(2100n),
      groups: { [N]: MERGED, [S]: MERGED, [W]: shown(900n) },
      otherAreas: 1200n,
    });
    expect(at([suspended('0100'), ...group('0100', 4)], COUNTRY).total).toEqual(WITHHELD);
  });

  it('shows a group where nobody sold as zero, without merging a neighbour into it', () => {
    const sellers = [...group('0100', 0, 3), ...group('1500', 6)];
    expect(at(sellers, COUNTRY)).toEqual({
      total: shown(600n),
      groups: { [N]: shown(0n), [S]: shown(600n) },
      otherAreas: null,
    });
    expect(at(sellers, { region: 'N', area: null }).total).toEqual(shown(0n));
    expect(at(sellers, { region: 'S', area: null }).total).toEqual(shown(600n));
  });

  it('treats it as small for a viewer who may not see who sells', () => {
    const blind = { everyAmount: false, mayKnowWhoSells: false };
    const sellers = [...group('0100', 0, 3), ...group('1500', 6), ...group('2100', 9)];
    expect(at(sellers, COUNTRY, blind).groups).toEqual({
      [N]: MERGED,
      [S]: MERGED,
      [W]: shown(900n),
    });
    expect(at(sellers, { region: 'N', area: null }, blind).total).toEqual(WITHHELD);
    expect(moneyOfScope(sellers, { region: 'W', area: null }, levels, blind).noMoney).toEqual(
      WITHHELD,
    );
  });

  it('merges nothing for a viewer who may see every postcode', () => {
    expect(at([...group('0100', 1), ...group('1100', 1)], COUNTRY, EVERYTHING)).toEqual({
      total: shown(200n),
      groups: { [N]: shown(100n), [S]: shown(100n) },
      otherAreas: null,
    });
  });

  it('never leaves a figure of fewer than five to be read or subtracted, in 300 worlds', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const world = worldOf(10 + (seed % 90), { councils: seed % 2 === 0 }, seed);
      const { money, geography: places } = world;
      const visit = (scope: MapScope) => {
        const answer = moneyOfScope(money, scope, places.levels, GROUPS_ONLY);
        const own = countSelling(money, scope, places);
        if (rowKindOf(scope, places.levels) === null) {
          // No rows to add up: what is not shown is withheld, never in "Other areas".
          expect(answer.otherAreas).toBeNull();
          if (answer.total.status !== 'shown') {
            expect([...answer.groups.values()].every((f) => f.status === 'withheld')).toBe(true);
          }
        } else if (answer.total.status === 'shown' && !own.quiet) {
          expect(own.selling).toBeGreaterThanOrEqual(5);
          // What the shown rows leave of the total is exactly "Other areas", itself five or more.
          const rows = [...answer.groups.values()].reduce((sum, f) => sum + amountOf(f), 0n);
          expect(rows + (answer.otherAreas ?? 0n)).toBe(amountOf(answer.total));
          const merged = [...answer.groups].filter(([, f]) => f.status === 'merged');
          if (merged.length > 0) {
            expect(merged.length).toBeGreaterThan(1);
            const codes = new Set(merged.map(([code]) => code));
            expect(own.inGroups(codes)).toBeGreaterThanOrEqual(5);
          }
        }
        for (const [group, below] of scopesBelow(places, scope)) {
          const inner = moneyOfScope(money, below, places.levels, GROUPS_ONLY);
          const row = answer.groups.get(group);
          // An opened group never says more than its row did.
          if (row !== undefined) {
            expect(inner.total).toEqual(row.status === 'shown' ? row : WITHHELD);
          }
          visit(below);
        }
      };
      visit(COUNTRY);
    }
  });

  function countSelling(money: readonly SellerMoney[], scope: MapScope, places: MapGeography) {
    const own = money.map((m, n): PlacedSeller => ({
      ...m.place,
      sellerId: String(n),
      standing: 'approved',
      selling: false,
      postcode: null,
      counted: m.selling,
    }));
    const { total, groups } = countScope(own, scope, places.levels, null);
    const inScope = money.filter(
      ({ place }) =>
        (scope.region === null || place.region === scope.region) &&
        (scope.area === null || place.area === scope.area),
    );
    return {
      selling: total.approved,
      quiet: inScope.every(({ sold }) => !sold),
      inGroups: (codes: ReadonlySet<string>) =>
        [...groups].reduce((sum, [code, c]) => (codes.has(code) ? sum + c.approved : sum), 0),
    };
  }

  it('merges nothing at all when no group is small', () => {
    expect(mergedGroups([{ code: 'a', selling: 5, quiet: false }], true).size).toBe(0);
  });
});
