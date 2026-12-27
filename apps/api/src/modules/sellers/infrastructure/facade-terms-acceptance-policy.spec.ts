import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import { FacadeTermsAcceptancePolicy } from './facade-terms-acceptance-policy';

const context = {} as CallContext;
const policy = (answer: unknown) => {
  const asked: unknown[] = [];
  const read = new FacadeTermsAcceptancePolicy({
    lawRule: (...input) => {
      asked.push(input);
      return Promise.resolve(answer as never);
    },
  });
  return { asked, rule: () => read.rule(context) };
};

describe('FacadeTermsAcceptancePolicy', () => {
  it('takes the rule in force', async () => {
    const values = { whenNew: 'stop-sales', acceptDays: 45, reminderDays: 5 };
    const { asked, rule } = policy(ok({ values, versionId: null }));
    expect(await rule()).toEqual(values);
    expect(asked).toEqual([[context, 'seller-terms-acceptance']]);
  });

  it('asks nobody without a rule, and fails while the rule cannot be read', async () => {
    expect(await policy(ok(null)).rule()).toMatchObject({ whenNew: 'not-asked' });
    await expect(policy(err({ code: 'access.unavailable' })).rule()).rejects.toThrow();
  });
});
