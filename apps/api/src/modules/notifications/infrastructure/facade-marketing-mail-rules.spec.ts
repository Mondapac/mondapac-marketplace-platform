import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { Logger } from '@nestjs/common';
import { LAW_RULES, type LawRuleNumberField } from '../../settings/domain/law-rules';
import { MARKETING_MAIL_SLOT_RETENTION_DAYS } from '../domain/marketing-mail-limits';
import { FacadeMarketingMailRules } from './facade-marketing-mail-rules';

const context: CallContext = testCallContext(testMarketContext('ZZ', 'default'), 'system');
const rules = (answer: unknown) =>
  new FacadeMarketingMailRules({ lawRule: () => Promise.resolve(answer as never) });

describe('FacadeMarketingMailRules', () => {
  it('takes the limits in force, with the minutes of the day as times', async () => {
    const values = { maxMessages: 1, perDays: 14, quietFrom: 1230, quietUntil: 5 };
    expect(
      await rules(ok({ rule: 'marketing-mail', values, versionId: null })).inForce(context),
    ).toEqual({
      perWindow: 1,
      windowDays: 14,
      quiet: { from: '20:30', until: '00:05' },
    });
  });

  it('has none without a rule, and none and a warning while it cannot be read', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    expect(await rules(ok(null)).inForce(context)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(await rules(err({ code: 'access.unavailable' })).inForce(context)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('allows no window longer than the slots are kept, and no more mails than there are slots', () => {
    const max = Object.fromEntries(
      (LAW_RULES['marketing-mail'].fields as LawRuleNumberField[]).map(({ name, max }) => [
        name,
        max,
      ]),
    );
    expect(max.perDays).toBeLessThanOrEqual(MARKETING_MAIL_SLOT_RETENTION_DAYS);
    expect(max.maxMessages).toBe(2);
  });
});
