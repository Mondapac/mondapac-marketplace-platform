import type { CallContext } from '@mondapac/shared-kernel';
import { FakeRetentionPeriods } from '../../../../test/support/fake-retention-periods';
import { RuleTaxEvidencePolicy } from './rule-tax-evidence-policy';

const context = {} as CallContext;

describe('RuleTaxEvidencePolicy', () => {
  it('takes the days of the rule in force', async () => {
    const periods = new FakeRetentionPeriods();
    periods.values['tax-status-evidence'] = { retentionDays: 2557 };
    expect(await new RuleTaxEvidencePolicy(periods).retentionDays(context)).toBe(2557);
    expect(periods.asked).toEqual(['tax-status-evidence']);
  });

  it('keeps every file without a rule, on hold, and while the rule cannot be read', async () => {
    const [none, held, down] = [1, 2, 3].map(() => new FakeRetentionPeriods());
    none!.values['tax-status-evidence'] = null;
    held!.held.add('tax-status-evidence');
    down!.down = true;
    for (const periods of [none!, held!, down!]) {
      expect(await new RuleTaxEvidencePolicy(periods).retentionDays(context)).toBeNull();
    }
  });
});
