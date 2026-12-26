import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import { FacadeTaxEvidencePolicy } from './facade-tax-evidence-policy';

const context = {} as CallContext;
const policy = (answer: unknown) => {
  const asked: unknown[] = [];
  const read = new FacadeTaxEvidencePolicy({
    lawRule: (...input) => {
      asked.push(input);
      return Promise.resolve(answer as never);
    },
  });
  return { asked, days: () => read.retentionDays(context) };
};

describe('FacadeTaxEvidencePolicy', () => {
  it('takes the days of the rule in force', async () => {
    const values = { retentionDays: 2557 };
    const { asked, days } = policy(ok({ values, versionId: null }));
    expect(await days()).toBe(2557);
    expect(asked).toEqual([[context, 'tax-status-evidence']]);
  });

  it('keeps every file without a rule, and while the rule cannot be read', async () => {
    expect(await policy(ok(null)).days()).toBeNull();
    expect(await policy(err({ code: 'access.unavailable' })).days()).toBeNull();
  });
});
