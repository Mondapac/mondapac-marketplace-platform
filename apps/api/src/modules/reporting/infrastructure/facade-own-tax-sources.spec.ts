import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import { FacadeOwnTaxSources } from './facade-own-tax-sources';

const context = { market: { marketId: 'ZZ' } } as unknown as CallContext;

describe('what the tax report asks of the law and tax rules', () => {
  const sourcesOf = (settings: Partial<SettingsFacade>, zone = 'Asia/Tokyo') =>
    new FacadeOwnTaxSources({} as never, {} as never, settings as SettingsFacade, {
      zoneOf: () => zone,
    });

  it('counts a change of the costs from the Market`s day it started on', async () => {
    const lawRuleTimeline = jest.fn().mockResolvedValue(
      ok([
        { values: null, since: null },
        {
          values: { courierInvoices: 'claimed', cardFees: 'not-claimed' },
          since: Temporal.Instant.from('2026-12-26T23:30:00Z'),
        },
      ]),
    );
    expect(await sourcesOf({ lawRuleTimeline }).costClaims(context)).toEqual([
      { from: null, courierInvoices: null, cardFees: null },
      { from: '2026-12-27', courierInvoices: 'claimed', cardFees: 'not-claimed' },
    ]);
    expect(lawRuleTimeline).toHaveBeenCalledWith(context, 'own-tax-costs');
    const utc = await sourcesOf({ lawRuleTimeline }, 'UTC').costClaims(context);
    expect(utc[1]?.from).toBe('2026-12-26');
  });

  it('counts refunds of Mondapac`s own income as the rule of the limit says', async () => {
    const values = { thresholdMinor: 9, warnFromPercent: 80, refunds: 'subtracted' };
    const lawRule = jest
      .fn()
      .mockResolvedValue(ok({ values: { ...values, projectionDays: 90 }, versionId: null }));
    expect(await sourcesOf({ lawRule }).registrationLimit(context)).toEqual(values);
  });

  it('throws when a rule cannot be read, and never guesses one', async () => {
    const down = () => Promise.resolve(err({ code: 'access.unavailable' as const }));
    const sources = sourcesOf({ lawRule: down, lawRuleTimeline: down });
    await expect(sources.costClaims(context)).rejects.toThrow('own-tax-costs');
    await expect(sources.registrationLimit(context)).rejects.toThrow();
  });
});
