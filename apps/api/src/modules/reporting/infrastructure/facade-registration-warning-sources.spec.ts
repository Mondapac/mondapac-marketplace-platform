import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FacadeRegistrationWarningSources } from './facade-registration-warning-sources';

const parsed = parseId('01990000-0000-7000-8000-0000000000a3');
if (!parsed.ok) throw new Error('bad id');
const SELLER = parsed.value as Id<'Seller'>;
const NOW = Temporal.Instant.from('2026-12-27T00:00:00Z');
const market = testMarketContext('AU', 'default');
const context = testCallContext(
  market,
  testAuthenticatedActor(market, {
    ...{ population: 'seller', sellerId: SELLER },
    ...{ accountId: parsed.value as Id<'Account'>, sessionId: parsed.value as Id<'Session'> },
  }),
);

describe('what the registration warning reads of settings and sellers', () => {
  const lawRule = jest.fn();
  const taxRegistrationOf = jest.fn();
  const operatingZones = jest.fn();
  const sources = new FacadeRegistrationWarningSources(
    { lawRule },
    { taxRegistrationOf },
    { operatingZones },
    new FixedClock(NOW),
  );
  beforeEach(() => jest.resetAllMocks());

  it('passes the caller, the seller and now on, and the answers back', async () => {
    const values = { thresholdMinor: 1, warnFromPercent: 80 };
    lawRule.mockResolvedValue(ok({ values, versionId: null }));
    expect(await sources.rule(context)).toBe(values);
    expect(lawRule).toHaveBeenCalledWith(context, 'seller-registration-warning');
    lawRule.mockResolvedValue(ok(null));
    expect(await sources.rule(context)).toBeNull();

    for (const registered of [true, false, null]) {
      taxRegistrationOf.mockResolvedValue(ok(new Map([[SELLER, { registered, periodId: null }]])));
      expect(await sources.registered(context, SELLER)).toBe(registered);
    }
    expect(taxRegistrationOf).toHaveBeenLastCalledWith(context, [SELLER], NOW);

    operatingZones.mockResolvedValue(ok(new Map([[SELLER, 'Australia/Perth']])));
    expect(await sources.zoneOf(context, SELLER)).toBe('Australia/Perth');
    operatingZones.mockResolvedValue(ok(new Map()));
    expect(await sources.zoneOf(context, SELLER)).toBeNull();
  });

  it('throws when an owner cannot answer: never "no rule" or "not registered"', async () => {
    lawRule.mockResolvedValue(err({ code: 'access.unavailable' }));
    taxRegistrationOf.mockResolvedValue(err({ code: 'sellers.unavailable' }));
    operatingZones.mockResolvedValue(err({ code: 'sellers.unavailable' }));
    await expect(sources.rule(context)).rejects.toThrow();
    await expect(sources.registered(context, SELLER)).rejects.toThrow();
    await expect(sources.zoneOf(context, SELLER)).rejects.toThrow();
    // An answer that leaves the seller out is no answer either.
    taxRegistrationOf.mockResolvedValue(ok(new Map()));
    await expect(sources.registered(context, SELLER)).rejects.toThrow();
  });
});
