import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import { PLATFORM_DISCOUNT_TAX } from '../domain/discounts';
import { FacadePlatformDiscountTaxRule } from './facade-platform-discount-tax-rule';

const context = {} as CallContext;
const rule = (answer: unknown) => {
  const asked: unknown[] = [];
  const read = new FacadePlatformDiscountTaxRule({
    lawRule: (...input) => {
      asked.push(input);
      return Promise.resolve(answer as never);
    },
  });
  return { asked, inForce: () => read.inForce(context) };
};

describe('FacadePlatformDiscountTaxRule', () => {
  it.each(PLATFORM_DISCOUNT_TAX)('gives the rule in force: %s', async (taxableAmount) => {
    const { asked, inForce } = rule(ok({ values: { taxableAmount }, versionId: null }));
    expect(await inForce()).toBe(taxableAmount);
    expect(asked).toEqual([[context, 'platform-discount-tax']]);
  });

  it('has no answer of its own: no rule, or one that cannot be read, is a fault', async () => {
    await expect(rule(ok(null)).inForce()).rejects.toThrow('has no');
    await expect(rule(err({ code: 'access.unavailable' })).inForce()).rejects.toThrow('cannot');
  });
});
