import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import { FacadePayoutAccountPolicy } from './facade-payout-account-policy';

const context = {} as CallContext;
const policy = (answer: unknown) => {
  const asked: unknown[] = [];
  const read = new FacadePayoutAccountPolicy({
    lawRule: (...input) => {
      asked.push(input);
      return Promise.resolve(answer as never);
    },
  });
  return { asked, rule: () => read.rule(context) };
};

describe('FacadePayoutAccountPolicy', () => {
  it('takes the rule in force', async () => {
    const values = { whenMissing: 'stop-sales', stopDays: 45, reminderDays: 5, reviewDays: 90 };
    const { asked, rule } = policy(ok({ values, versionId: null }));
    expect(await rule()).toEqual(values);
    expect(asked).toEqual([[context, 'seller-payout-account']]);
  });

  it('does nothing without a rule, and fails while the rule cannot be read', async () => {
    expect(await policy(ok(null)).rule()).toMatchObject({ whenMissing: 'nothing' });
    await expect(policy(err({ code: 'access.unavailable' })).rule()).rejects.toThrow();
  });
});
