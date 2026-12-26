import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { expectSystemOnly } from '../../../../../test/support/system-only-denial';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { AccessReviewersUnavailableError, type AccessReviewer } from '../ports/access-reviewers';
import type { AccountRepository } from '../ports/account.repository';
import {
  MAIL_TEXT_ALERT_KEY,
  MailTextAlert,
  MAX_MAIL_TEXT_ALERT_RECIPIENTS,
} from './mail-text-alert.use-case';

// Who is told that the text of an email changed, and who changed it (email texts plan PR 1.1), on both Market
// fixtures: the system actor only, the fixed publish key, the name of an admin only, the cap, and a failed
// read that answers unavailable, never a guess. The rule of the recipients is in reviewer-notice.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

const holder = (n: number): AccessReviewer => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return { accountId: parsed.value as Id<'Account'>, email: `admin.${n}@admin.test` };
};
const AUTHOR = holder(9).accountId;

describe.each([['AU'], ['ZZ']] as const)('mailTextAlert in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system', 'mail-text-alert-0001');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let calls: string[];
  let holders: () => Promise<readonly AccessReviewer[]>;
  let author: { state: { population: string; displayName: string } } | null;
  const run = (context: CallContext = system) =>
    new MailTextAlert(gate, {
      keyHolders: {
        holdersOf: (asked, key) => {
          calls.push(`${asked.marketId} ${key}`);
          return holders();
        },
      },
      unitOfWork: new FakeUnitOfWork(),
      accounts: {
        findById: (asked: MarketContext, id: string) =>
          Promise.resolve(asked.marketId === code && id === AUTHOR ? author : null),
      } as unknown as AccountRepository,
    }).execute(context, { changedBy: AUTHOR });

  beforeEach(() => {
    calls = [];
    holders = () => Promise.resolve([holder(1), holder(2)]);
    author = { state: { population: 'admin', displayName: 'Ada' } };
  });
  afterEach(() => jest.restoreAllMocks());

  it('answers the holders of the publish key, and the name of the admin', async () => {
    expect(await run()).toEqual(
      ok({ recipients: ['admin.1@admin.test', 'admin.2@admin.test'], changedByName: 'Ada' }),
    );
    expect(calls).toEqual([`${code} ${MAIL_TEXT_ALERT_KEY}`]);
  });

  it('names nobody but an admin', async () => {
    author = { state: { population: 'customer', displayName: 'Cy' } };
    expect(await run()).toMatchObject({ value: { changedByName: null } });
    author = null;
    expect(await run()).toMatchObject({ value: { changedByName: null } });
  });

  it('is for the system actor only, and reads nothing for another actor', async () => {
    await expectSystemOnly(code, run);
    expect(calls).toEqual([]);
  });

  it('caps the answer with a log of the count, and answers a failed read as unavailable', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const many = Array.from({ length: MAX_MAIL_TEXT_ALERT_RECIPIENTS + 5 }, (_, n) =>
      holder(n + 1),
    );
    holders = () => Promise.resolve(many);
    const result = await run();
    expect(result.ok && result.value.recipients).toHaveLength(MAX_MAIL_TEXT_ALERT_RECIPIENTS);
    holders = () => Promise.reject(new AccessReviewersUnavailableError());
    expect(await run()).toEqual(err({ code: 'access.unavailable' }));
    expect(error).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(error.mock.calls)).not.toContain('@');
  });
});
