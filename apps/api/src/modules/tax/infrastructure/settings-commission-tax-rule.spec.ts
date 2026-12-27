import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import { COMMISSION_TAX_METHODS } from '../domain/commission-tax';
import { SettingsCommissionTaxRule } from './settings-commission-tax-rule';

const context = {} as CallContext;
const rule = (answer: unknown) => {
  const asked: unknown[] = [];
  const read = new SettingsCommissionTaxRule({
    lawRule: (...input) => {
      asked.push(input);
      return Promise.resolve(answer as never);
    },
  });
  return { asked, inForce: () => read.inForce(context) };
};

describe('SettingsCommissionTaxRule', () => {
  it.each(COMMISSION_TAX_METHODS)('gives the rule in force: %s', async (commissionTax) => {
    const { asked, inForce } = rule(ok({ values: { commissionTax }, versionId: null }));
    expect(await inForce()).toBe(commissionTax);
    expect(asked).toEqual([[context, 'commission-tax']]);
  });

  it('has no answer of its own: no rule, or one that cannot be read, is a fault', async () => {
    await expect(rule(ok(null)).inForce()).rejects.toThrow('has no');
    await expect(rule(err({ code: 'access.unavailable' })).inForce()).rejects.toThrow('cannot');
  });
});
