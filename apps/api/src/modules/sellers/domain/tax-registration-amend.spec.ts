import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import { changedTime, SellerTaxProfile, type TaxAmendment } from './tax-registration';

// An admin's evidenced change of a tax registration (ADR-0073 decisions 2.6 and 2.7; tax section PR
// 0.5) and the time it changes, on the zones of both Market fixtures.

const SELLER = '01928a3c-0000-7000-8000-000000000001' as Id<'Seller'>;
const ADMIN = '01928a3c-0000-7000-8000-0000000000a1' as Id<'Account'>;
const idOf = (n: number) =>
  `01928a3c-0000-7000-8000-00000000f${String(n).padStart(3, '0')}` as Id<'TaxRegistrationPeriod'>;
const NOW = Temporal.Instant.from('2026-12-25T05:00:00Z');
const day = (text: string) => Temporal.PlainDate.from(text);

describe.each([
  { marketId: 'AU' as MarketId, zone: 'Australia/Brisbane' },
  { marketId: 'ZZ' as MarketId, zone: 'Pacific/Auckland' },
])('SellerTaxProfile.amend in $marketId', ({ marketId, zone }) => {
  const startOf = (text: string) => day(text).toZonedDateTime(zone).toInstant();
  const empty = () =>
    SellerTaxProfile.restore({ sellerId: SELLER, marketId, version: 1, periods: [] });
  let next = 0;
  const amendment = (input: Partial<TaxAmendment>): TaxAmendment => ({
    kind: 'change',
    periodId: idOf((next += 1)),
    targetPeriodId: null,
    registeredForIndirectTax: true,
    effectiveFromLocal: null,
    zone,
    accountId: ADMIN,
    now: NOW,
    ...input,
  });
  /** Not registered from 12 January, registered from 1 July; as a later unit reads it. */
  const twoPeriods = () => {
    const profile = empty();
    const first = profile.amend(
      amendment({
        kind: 'first',
        registeredForIndirectTax: false,
        effectiveFromLocal: day('2026-01-12'),
      }),
    );
    const second = profile.amend(amendment({ effectiveFromLocal: day('2026-07-01') }));
    if (!first.ok || !second.ok) throw new Error('fixture');
    const { sellerId, version, periods } = profile;
    return {
      profile: SellerTaxProfile.restore({ sellerId, marketId, version, periods }),
      first: first.value,
      second: second.value,
    };
  };

  it('records a first period from now, or from a past day, by the admin', () => {
    const now = empty();
    expect(now.amend(amendment({ kind: 'first' }))).toMatchObject({
      ok: true,
      value: { validTo: null, recordedBy: { kind: 'admin', accountId: ADMIN } },
    });
    expect(now.periods[0]!.validFrom.equals(NOW)).toBe(true);
    expect(now.version).toBe(2);

    const past = empty();
    past.amend(amendment({ kind: 'first', effectiveFromLocal: day('2025-07-01') }));
    expect(past.periods[0]!.validFrom.equals(startOf('2025-07-01'))).toBe(true);
    expect(past.amend(amendment({ kind: 'first' }))).toEqual({
      ok: false,
      error: { code: 'tax.period-exists' },
    });
  });

  it('closes the open period where the other answer starts', () => {
    const { profile, first, second } = twoPeriods();
    expect(profile.periods.map(({ id }) => id)).toEqual([first.id, second.id]);
    expect(profile.periods[0]!.validTo?.equals(second.validFrom)).toBe(true);

    const changed = profile.amend(
      amendment({ registeredForIndirectTax: false, effectiveFromLocal: day('2026-12-01') }),
    );
    expect(changed.ok).toBe(true);
    expect(profile.changes).toMatchObject({ replaced: [], deleted: [] });
    expect(profile.changes.validToChanged).toHaveLength(1);
    expect(profile.pendingEventsOf(SELLER as string as Id<'SellerTaxProfile'>)).toHaveLength(1);
  });

  it.each([
    ['tax.registration-unchanged', { registeredForIndirectTax: true }],
    ['tax.effective-from-future', { effectiveFromLocal: day('2027-01-01') }],
    ['tax.effective-from-range', { effectiveFromLocal: day('1969-12-31') }],
    [
      'tax.period-order',
      { registeredForIndirectTax: false, effectiveFromLocal: day('2026-07-01') },
    ],
    [
      'tax.period-order',
      { registeredForIndirectTax: false, effectiveFromLocal: day('2026-03-01') },
    ],
  ] as const)('refuses a change with %s', (code, input) => {
    const { profile } = twoPeriods();
    expect(profile.amend(amendment(input))).toEqual({ ok: false, error: { code } });
    expect(profile.version).toBe(profile.persistedVersion);
  });

  it('corrects a started period: the old row is marked, never closed or deleted', () => {
    const { profile, first, second } = twoPeriods();
    const corrected = profile.amend(
      amendment({
        kind: 'correct',
        targetPeriodId: second.id,
        effectiveFromLocal: day('2026-05-01'),
      }),
    );
    if (!corrected.ok) throw new Error(corrected.error.code);
    const { id, validFrom, validTo } = corrected.value;
    expect(validFrom.equals(startOf('2026-05-01'))).toBe(true);
    expect(validTo).toBeNull();
    expect(profile.periods.map((period) => period.id)).toEqual([first.id, id]);
    expect(profile.periods[0]!.validTo?.equals(validFrom)).toBe(true);
    expect(profile.changes).toMatchObject({
      deleted: [],
      replaced: [{ id: second.id, at: NOW, by: id }],
    });
    expect(profile.changes.validToChanged.map((row) => row.id)).toEqual([first.id]);
  });

  it('keeps the very start when a correction only turns the answer round', () => {
    const profile = empty();
    profile.amend(amendment({ kind: 'first', registeredForIndirectTax: false }));
    const [wrong] = profile.periods;
    const corrected = profile.amend(amendment({ kind: 'correct', targetPeriodId: wrong!.id }));
    expect(corrected.ok && corrected.value.validFrom.equals(wrong!.validFrom)).toBe(true);
  });

  it.each([
    ['tax.period-not-found', { targetPeriodId: idOf(999) }],
    ['tax.registration-unchanged', {}],
    ['tax.period-order', { effectiveFromLocal: day('2026-01-12') }],
  ] as const)('refuses a correction with %s', (code, input) => {
    const { profile, second } = twoPeriods();
    expect(
      profile.amend(amendment({ kind: 'correct', targetPeriodId: second.id, ...input })),
    ).toEqual({ ok: false, error: { code } });
  });

  it('refuses to move a closed period past its own end', () => {
    const { profile, first } = twoPeriods();
    expect(
      profile.amend(
        amendment({
          kind: 'correct',
          targetPeriodId: first.id,
          registeredForIndirectTax: false,
          effectiveFromLocal: day('2026-07-01'),
        }),
      ),
    ).toEqual({ ok: false, error: { code: 'tax.period-order' } });
  });

  describe('changedTime', () => {
    const spansOf = (change: Partial<TaxAmendment>, on = twoPeriods()) => {
      const before = on.profile.periods;
      const amended = on.profile.amend(amendment({ targetPeriodId: on.second.id, ...change }));
      if (!amended.ok) throw new Error(amended.error.code);
      return changedTime(before, on.profile.periods, NOW).map(({ from, to }) => [
        from.toString(),
        to.toString(),
      ]);
    };

    it('is the time between the old start and the new one', () => {
      expect(spansOf({ kind: 'correct', effectiveFromLocal: day('2026-05-01') })).toEqual([
        [startOf('2026-05-01').toString(), startOf('2026-07-01').toString()],
      ]);
      expect(spansOf({ kind: 'correct', effectiveFromLocal: day('2026-08-01') })).toEqual([
        [startOf('2026-07-01').toString(), startOf('2026-08-01').toString()],
      ]);
    });

    it('is the whole period up to now when the answer turns round', () => {
      expect(spansOf({ kind: 'correct', registeredForIndirectTax: false })).toEqual([
        [startOf('2026-07-01').toString(), NOW.toString()],
      ]);
    });

    it('is nothing for a change from now on', () => {
      expect(
        spansOf({ kind: 'change', targetPeriodId: null, registeredForIndirectTax: false }),
      ).toEqual([]);
    });

    it('counts a first period from the day it starts: no answer before is not the same answer', () => {
      const profile = empty();
      profile.amend(
        amendment({
          kind: 'first',
          registeredForIndirectTax: false,
          effectiveFromLocal: day('2026-12-01'),
        }),
      );
      expect(changedTime([], profile.periods, NOW)).toHaveLength(1);
    });
  });
});
