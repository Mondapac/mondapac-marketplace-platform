import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { MailMessage } from '../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CustomerDirectoryRecord, IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import type { BuyerTermsChange } from '../../legal';
import type { SettingsFacade } from '../../settings';
import type { NoticeRecord } from '../domain/points-change-notice';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import type { TermsNoticeKey, TermsNoticeRepository } from './ports/terms-notice.repository';
import {
  SendTermsNotices,
  TERMS_NOTICE_PAGE_SIZE,
  type TermsNoticeDependencies,
} from './use-cases/send-terms-notices.use-case';

// The mail about a new version of the Terms of use on both Market fixtures, with the rule, legal,
// identity and the table in memory: nobody while the rule says so, then each earlier customer once.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const PUBLISHED = Temporal.Instant.from('2027-01-10T02:00:00Z');
const FAILED = err({ code: 'notifications.terms-notices-failed' });
type Account = Id<'Account'>;
const buyer = (n: number): Account => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Account;
};
const customer = (n: number, over: object = {}): CustomerDirectoryRecord => ({
  accountId: buyer(n),
  email: 'not-used@example.test',
  displayName: null,
  status: 'active',
  emailVerifiedAt: PUBLISHED,
  signedUpAt: PUBLISHED.subtract({ hours: 48 }),
  ...over,
});

class MemoryNotices implements TermsNoticeRepository {
  readonly rows = new Map<string, NoticeRecord>();
  readonly #key = (key: TermsNoticeKey) => `${key.versionNo}|${key.accountId}`;

  recordsOf(_market: unknown, versionNo: number, accountIds: readonly Account[]) {
    return Promise.resolve(
      new Map(
        accountIds.flatMap((accountId) => {
          const row = this.rows.get(this.#key({ versionNo, accountId }));
          return row === undefined ? [] : [[accountId, row] as const];
        }),
      ),
    );
  }
  take(
    _market: unknown,
    key: TermsNoticeKey,
    attempts: number,
    { nextTryAt }: { nextTryAt: Temporal.Instant },
  ) {
    if ((this.rows.get(this.#key(key))?.attempts ?? 0) !== attempts) return Promise.resolve(false);
    this.rows.set(this.#key(key), { attempts: attempts + 1, nextTryAt, sentAt: null });
    return Promise.resolve(true);
  }
  markSent(_market: unknown, key: TermsNoticeKey, sentAt: Temporal.Instant) {
    this.rows.set(this.#key(key), { ...this.rows.get(this.#key(key))!, sentAt });
    return Promise.resolve();
  }
}

describe.each(['AU', 'ZZ'])('the mails about new Terms of use in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId);
  const system = testCallContext(market, 'system');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let clock: FixedClock;
  let notices: MemoryNotices;
  let whenTermsChange: 'not-told' | 'email';
  let change: BuyerTermsChange | null;
  let customers: CustomerDirectoryRecord[];
  let refuses: (to: string) => boolean;
  let sent: MailMessage[];
  let onSend: () => void;
  let deps: TermsNoticeDependencies;

  const run = (over: Partial<TermsNoticeDependencies> = {}) =>
    new SendTermsNotices(gate, { ...deps, ...over }).execute(system, {});
  const later = (hours: number) => clock.set(clock.now().add({ hours }));
  const outcome = (sentNow: number, failed = 0) => ({
    ok: true,
    value: { outcomes: { sent: sentNow, 'no-address': 0, failed } },
  });

  beforeEach(() => {
    clock = new FixedClock(PUBLISHED.add({ hours: 25 }));
    notices = new MemoryNotices();
    whenTermsChange = 'email';
    change = { versionNo: 3, publishedAt: PUBLISHED };
    customers = [customer(1), customer(2)];
    refuses = () => false;
    sent = [];
    onSend = () => undefined;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      legal: { buyerTermsChange: () => Promise.resolve(ok(change)) },
      settings: {
        lawRule: () =>
          Promise.resolve(ok({ values: { whenTermsChange, noticeDays: 20 }, versionId: null })),
      } as unknown as Pick<SettingsFacade, 'lawRule'>,
      notices,
      identity: {
        customerDirectoryPage: (
          _context: unknown,
          { after, limit }: { after: Account | null; limit: number },
        ) =>
          Promise.resolve(
            ok(
              customers
                .filter(({ accountId }) => after === null || accountId > after)
                .slice(0, limit),
            ),
          ),
        contactEmailOf: (_context: unknown, target: { accountId: Account }) =>
          Promise.resolve(ok(`${target.accountId}@example.test`)),
        customerLanguageOf: () => Promise.resolve(ok(null)),
      } as unknown as IdentityFacade,
      languages: {} as LanguagesFacade,
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      transport: {
        send: (mail) => {
          onSend();
          if (refuses(mail.to)) return Promise.reject(new Error(`refused ${mail.to}`));
          sent.push(mail);
          return Promise.resolve();
        },
      },
      policy: new ConfigNotificationsPolicy(markets),
      clock,
    };
  });

  it('tells nobody under the starting value of the rule', async () => {
    whenTermsChange = 'not-told';
    expect(await run()).toMatchObject({ value: { versionNo: null } });
    expect(await run({ settings: { lawRule: () => Promise.resolve(ok(null)) } })).toMatchObject({
      value: { versionNo: null },
    });
    expect(sent).toEqual([]);
  });

  it('tells every earlier customer once, with the day and the page of the Market', async () => {
    customers.push(
      customer(3, { signedUpAt: PUBLISHED.add({ hours: 1 }) }),
      customer(4, { emailVerifiedAt: null }),
      customer(5, { status: 'disabled' }),
    );
    expect(await run()).toMatchObject(outcome(2));
    expect(sent.map(({ to }) => to)).toEqual([1, 2].map((n) => `${buyer(n)}@example.test`));
    expect(sent[0]).toMatchObject({
      family: 'account',
      marketId: market.marketId,
      from: { address: config.identity.mail.fromAddress },
    });
    // Published on 10 January, announced on the 11th: 20 full days and two for the sending.
    expect(sent[0]!.text).toMatch(/applies from [^.]*2027/);
    expect(sent[0]!.text).toContain(`\n${config.notifications!.termsPage}\n`);
    later(1);
    expect(await run()).toMatchObject(outcome(0));
  });

  it('waits a day, leaves out the first version and an old one', async () => {
    clock.set(PUBLISHED.add({ hours: 23 }));
    expect(await run()).toMatchObject({ value: { versionNo: null } });
    clock.set(PUBLISHED.add({ hours: 31 * 24 }));
    expect(await run()).toMatchObject({ value: { versionNo: null } });
    clock.set(PUBLISHED.add({ hours: 25 }));
    change = null;
    expect(await run()).toMatchObject({ value: { versionNo: null } });
    expect(sent).toEqual([]);
  });

  it('tells about the next version too', async () => {
    await run();
    change = { versionNo: 4, publishedAt: PUBLISHED.add({ hours: 48 }) };
    clock.set(PUBLISHED.add({ hours: 73 }));
    expect(await run()).toMatchObject({ value: { versionNo: 4, outcomes: { sent: 2 } } });
  });

  it('ends with the page of customers when the rule is switched off meanwhile', async () => {
    customers = Array.from({ length: TERMS_NOTICE_PAGE_SIZE + 1 }, (_, n) => customer(n + 1));
    onSend = () => (whenTermsChange = 'not-told');
    expect(await run()).toMatchObject(outcome(TERMS_NOTICE_PAGE_SIZE));
    whenTermsChange = 'email';
    expect(await run()).toMatchObject(outcome(1));
  });

  it('tries one bad address again later', async () => {
    refuses = (to) => to.startsWith(buyer(1));
    expect(await run()).toMatchObject(outcome(1, 1));
    expect(await run()).toMatchObject(outcome(0));
    refuses = () => false;
    later(1);
    expect(await run()).toMatchObject(outcome(1));
  });

  it('ends and reports the run after five refusals in a row, without an address in the log', async () => {
    const warned = jest.spyOn(process.stdout, 'write').mockReturnValue(true);
    try {
      customers = Array.from({ length: 9 }, (_, n) => customer(n + 1));
      refuses = () => true;
      expect(await run()).toEqual(FAILED);
      expect(notices.rows.size).toBe(5);
      expect(JSON.stringify(warned.mock.calls)).not.toContain('example.test');
    } finally {
      warned.mockRestore();
    }
  });

  it('reports a run when the rule or legal does not answer', async () => {
    const down = () => Promise.resolve(err({ code: 'down' }));
    const settings = { lawRule: down } as unknown as TermsNoticeDependencies['settings'];
    const legal = { buyerTermsChange: down } as unknown as TermsNoticeDependencies['legal'];
    expect(await run({ settings })).toEqual(FAILED);
    expect(await run({ legal })).toEqual(FAILED);
    expect(sent).toEqual([]);
  });

  it('is for the system only', async () => {
    const actor = testAuthenticatedActor(market, {
      population: 'customer',
      accountId: buyer(1),
      sessionId: '01990000-0000-7000-8000-00000000a002' as Id<'Session'>,
      sellerId: null,
    });
    const denied = err({ code: 'access.denied' });
    expect(
      await new SendTermsNotices(gate, deps).execute(testCallContext(market, actor), {}),
    ).toEqual(denied);
  });
});
