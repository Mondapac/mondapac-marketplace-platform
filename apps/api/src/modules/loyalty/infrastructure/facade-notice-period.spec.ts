import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import { LAW_RULES, type LawRuleNumberField } from '../../settings/domain/law-rules';
import { MAX_AHEAD_DAYS } from '../domain/program-draft';
import { FacadeNoticePeriod } from './facade-notice-period';

const context = {} as CallContext;

describe('FacadeNoticePeriod of loyalty', () => {
  it('takes the days of the rule in force, and none while it cannot be read', async () => {
    const asked: unknown[] = [];
    const days = (answer: unknown) =>
      new FacadeNoticePeriod({
        lawRule: (_context, rule) => {
          asked.push(rule);
          return Promise.resolve(answer as never);
        },
      }).days(context);
    expect(await days(ok({ values: { days: 45 }, versionId: null }))).toBe(45);
    expect(await days(ok(null))).toBeNull();
    expect(await days(err({ code: 'access.unavailable' }))).toBeNull();
    expect(new Set(asked)).toEqual(new Set(['points-notice']));
  });

  it('leaves a start to choose after the longest notice, its sending and the rest of a month', () => {
    const { max } = LAW_RULES['points-notice'].fields[0] as LawRuleNumberField;
    expect(max + 1 + 31).toBeLessThanOrEqual(MAX_AHEAD_DAYS);
  });
});
