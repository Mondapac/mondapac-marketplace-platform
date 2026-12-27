import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import { MAX_PRICE_HISTORY_WINDOW_DAYS } from '../../pricing';
import { LAW_RULES, type LawRuleNumberField } from '../../settings/domain/law-rules';
import { FacadeWasPriceRules } from './facade-was-price-rules';

const context = {} as CallContext;
const rules = (answer: unknown) =>
  new FacadeWasPriceRules({ lawRule: () => Promise.resolve(answer as never) });

describe('FacadeWasPriceRules', () => {
  it('takes the rule in force', async () => {
    const values = { windowDays: 120, minDaysAtPrice: 30 };
    const read = rules(ok({ rule: 'was-price', values, versionId: null }));
    expect(await read.inForce(context)).toEqual(values);
  });

  it('has none without a rule, and while it cannot be read', async () => {
    expect(await rules(ok(null)).inForce(context)).toBeNull();
    expect(await rules(err({ code: 'access.unavailable' })).inForce(context)).toBeNull();
  });

  it('never asks further back than the history of prices answers', () => {
    const [window] = LAW_RULES['was-price'].fields as LawRuleNumberField[];
    expect(window).toMatchObject({ name: 'windowDays' });
    expect(window!.max).toBeLessThanOrEqual(MAX_PRICE_HISTORY_WINDOW_DAYS);
  });
});
