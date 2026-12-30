import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SettingsFacade } from '../../settings';
import { FacadeBuyingGatePolicy } from './facade-buying-gate-policy';

type Rule =
  'throws' | 'unavailable' | 'none' | { gate: 'off' | 'on'; difference: 'warn' | 'close' };

describe('the rule of the buying gate (ADR-0073 decisions 3.4 and 3.8)', () => {
  const AU = testCallContext(testMarketContext('AU', 'default'), 'system');
  const ZZ = testCallContext(testMarketContext('ZZ', 'default'), 'system');
  let rule: Rule;
  const lawRule = jest.fn(() => {
    if (rule === 'throws') return Promise.reject(new Error('read failed'));
    if (rule === 'unavailable') return Promise.resolve(err({ code: 'access.unavailable' }));
    return Promise.resolve(ok(rule === 'none' ? null : { values: rule, versionId: null }));
  });
  const policy = () =>
    new FacadeBuyingGatePolicy({ lawRule } as unknown as Pick<SettingsFacade, 'lawRule'>);

  it('says what the rule in force says', async () => {
    const gate = policy();
    rule = { gate: 'off', difference: 'warn' };
    expect(await gate.read(AU)).toEqual({ enforced: false, differenceCloses: false, fresh: true });
    rule = { gate: 'on', difference: 'close' };
    expect(await gate.read(AU)).toEqual({ enforced: true, differenceCloses: true, fresh: true });
    expect(lawRule).toHaveBeenCalledWith(AU, 'buying-gate');
  });

  it.each(['throws', 'unavailable', 'none'] as const)(
    'gives the last good answer of the Market, else the safe one, when the rule %s',
    async (fault) => {
      const gate = policy();
      rule = { gate: 'off', difference: 'close' };
      await gate.read(AU);
      rule = fault;
      expect(await gate.read(AU)).toEqual({
        ...{ enforced: false, differenceCloses: true },
        fresh: false,
      });
      expect(await gate.read(ZZ)).toEqual({
        ...{ enforced: true, differenceCloses: false },
        fresh: false,
      });
    },
  );
});
