import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, PendingEvent } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TransactionalUnitOfWork } from '../../../../../test/support/sellers-submit-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { MailMessage } from '../../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import type { AddressFormatSpec } from '../../domain/address';
import type { RateReservation } from '../../domain/rate-limits';
import { ConfigSellerMailPolicy } from '../../infrastructure/ai-access-notice-adapters';
import { HmacAreaWaitingSecrets } from '../../infrastructure/area-waiting-adapters';
import { HmacRateCounterKeys } from '../../infrastructure/hmac-rate-counter-keys';
import type { AreaWaitingEntryId } from '../ports/area-waiting';
import type { RateCounter, RateCounterRepository } from '../ports/rate-counter.repository';
import type { DraftServiceArea } from '../ports/seller-market-formats';
import { InMemoryAreaWaitingStore } from '../testing/in-memory-area-waiting-store';
import { ConfirmAreaWaiting } from './confirm-area-waiting.use-case';
import { LeaveAreaWaiting } from './leave-area-waiting.use-case';
import { ViewAreaWaiting } from './view-area-waiting.use-case';
import { NotifyOpenedAreas } from './notify-opened-areas.use-case';
import { PurgeAreaWaiting } from './purge-area-waiting.use-case';
import { RequestAreaWaiting } from './request-area-waiting.use-case';
import { SendAreaWaitingConfirmation } from './send-area-waiting-confirmation.use-case';

// The waiting list of areas that take no sellers yet (seller sign-up journey PR 1.4), from the request
// to the mail that the area is open, on both Market fixtures. The table and its races on PostgreSQL:
// test/db/sellers-area-waiting.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, null);
const START = Temporal.Instant.from('2026-12-26T01:00:00Z');
const EMAIL = 'amina.canary@example.test';
const CONSENT = 'area-waiting-1';
const SECRET = new Uint8Array(32).fill(7);

class Counters implements RateCounterRepository {
  readonly counts = new Map<string, number>();
  down = false;
  reserve(
    market: MarketContext,
    counters: readonly RateCounter[],
  ): Promise<readonly RateReservation[]> {
    if (this.down) return Promise.reject(new Error('counters down'));
    return Promise.resolve(
      counters.map(({ limit: { kind }, keyHash }) => {
        const key = `${market.marketId}|${kind}|${Buffer.from(keyHash).toString('hex')}`;
        const count = (this.counts.get(key) ?? 0) + 1;
        this.counts.set(key, count);
        return { kind, count, windowStartedAt: START };
      }),
    );
  }
  release = () => Promise.reject(new Error('not used here'));
  purgeStartedBefore = () => Promise.reject(new Error('not used here'));
  total = (kind: string) =>
    [...this.counts].reduce((sum, [key, n]) => (key.split('|')[1] === kind ? sum + n : sum), 0);
}

function setUp(code: string) {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const time = { now: START };
  const clock = { now: () => time.now };
  const ids = new SequenceIdGenerator(new FixedClock(START));
  const store = new InMemoryAreaWaitingStore();
  const counters = new Counters();
  const unitOfWork = new TransactionalUnitOfWork([store]);
  const events: PendingEvent[] = [];
  const sent: MailMessage[] = [];
  const areas = new Map<string, DraftServiceArea>([
    ['4119', { code: 'south', sellerOnboardingEnabled: false }],
    ['4120', { code: 'south', sellerOnboardingEnabled: false }],
    ['4000', { code: 'centre', sellerOnboardingEnabled: true }],
  ]);
  const state = { months: 12 as number | null, signUpOpen: true, list: true, asked: 0 };
  /** Runs before a mail goes out; throws to make it fail. */
  const mail: { before: (message: MailMessage) => void | Promise<void> } = {
    before: () => undefined,
  };
  const pages = {
    listPage: 'https://shop.example/sell/waiting-list',
    signUpPage: 'https://shop.example/sell',
  };
  const secrets = new HmacAreaWaitingSecrets(SECRET);
  const deps = {
    unitOfWork,
    clock,
    waiting: store,
    waitingSecrets: secrets,
    waitingPolicy: {
      pagesOf: () => (state.list ? pages : null),
      monthsKept: () => {
        state.asked += 1;
        return Promise.resolve(state.months);
      },
      signUpOpen: () => Promise.resolve(state.signUpOpen),
    },
    areas: {
      areaFor: (_market: MarketContext, postcode: string) =>
        Promise.resolve(areas.get(postcode) ?? null),
      lookup: () => Promise.resolve((postcode: string) => areas.get(postcode) ?? null),
    },
    transport: {
      send: async (message: MailMessage) => {
        if (unitOfWork.open) throw new Error('a mail inside a unit of work');
        await mail.before(message);
        sent.push(message);
      },
    },
    mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
    mailPolicy: new ConfigSellerMailPolicy(markets),
  };
  const request = new RequestAreaWaiting(gate, {
    ...deps,
    addressFormats: { formatOf: () => ({ postcodePattern: '^[0-9]{4}$' }) as AddressFormatSpec },
    counters,
    counterKeys: new HmacRateCounterKeys(SECRET),
    outbox: {
      append: (_context: CallContext, records: readonly PendingEvent[]) => {
        events.push(...records);
        return Promise.resolve();
      },
    },
    ids,
  });
  const visitor = testCallContext(market, 'anonymous');
  const system = testCallContext(market, 'system', 'area-waiting');
  const confirmation = new SendAreaWaitingConfirmation(gate, deps);
  const send = (entryId: string) =>
    confirmation.execute(system, {
      entryId,
      delivery: {
        eventId: ids.next<'event'>(),
        subscriber: 'sellers.area-waiting-confirmation',
        attempt: 1,
      },
    });
  const ask = (input: Partial<Parameters<RequestAreaWaiting['execute']>[1]> = {}) =>
    request.execute(visitor, {
      ...{ email: EMAIL, postcode: '4119', consentVersion: CONSENT, origin: '192.0.2.1' },
      ...input,
    });
  const confirm = new ConfirmAreaWaiting(gate, deps);
  const tokenOf = (id: AreaWaitingEntryId) => secrets.tokenOf(market, id);
  return {
    ...{ market, store, counters, events, sent, areas, state, mail, time, ask, send, tokenOf },
    view: (token: unknown) => new ViewAreaWaiting(gate, deps).execute(visitor, { token }),
    confirm: (token: unknown) => confirm.execute(visitor, { token }),
    leave: (token: unknown) => new LeaveAreaWaiting(gate, deps).execute(visitor, { token }),
    purge: (context = system) => new PurgeAreaWaiting(gate, deps).execute(context),
    notify: (context = system) => new NotifyOpenedAreas(gate, deps).execute(context),
    visitor,
    /** Asks and confirms; answers the entry's id. */
    join: async (email = EMAIL, postcode = '4119') => {
      expect(await ask({ email, postcode, origin: email })).toEqual({
        ok: true,
        value: 'accepted',
      });
      const { id } = store.rows.at(-1)!;
      await confirm.execute(visitor, { token: tokenOf(id) });
      return id;
    },
  };
}

let logs: jest.SpyInstance[];
beforeEach(() => {
  logs = (['log', 'warn', 'error'] as const).map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
  );
});
afterEach(() => {
  // No address, no postcode and no link in any log line of any test.
  const lines = JSON.stringify(calls());
  expect(lines).not.toMatch(/canary|4119|w1\./);
  jest.restoreAllMocks();
});
const calls = () => logs.flatMap((spy) => spy.mock.calls as unknown[][]);
const logged = (msg: string) =>
  calls().filter(([line]) => (line as { msg?: string }).msg === msg).length;

describe.each(TEST_MARKETS)('the waiting list of closed areas in market %s', (code) => {
  describe('the request', () => {
    it('stores one unconfirmed entry with the text agreed to, and asks for its mail', async () => {
      const t = setUp(code);
      expect(await t.ask({ email: ` ${EMAIL.toUpperCase()} `, postcode: ' 4119 ' })).toEqual({
        ok: true,
        value: 'accepted',
      });
      expect(t.store.rows).toEqual([
        expect.objectContaining({
          marketId: code,
          email: EMAIL,
          postcode: '4119',
          consentVersion: CONSENT,
          createdAt: START,
          confirmedAt: null,
        }),
      ]);
      expect(t.events).toHaveLength(1);
      expect(t.events[0]!.payload).toEqual({ entryId: t.store.rows[0]!.id });
      expect(JSON.stringify(t.events)).not.toContain('canary');
    });

    it('answers a known address as an unknown one, and leaves its place alone', async () => {
      const t = setUp(code);
      const first = await t.join();
      expect(await t.ask({ postcode: '4120' })).toEqual({ ok: true, value: 'accepted' });
      expect(t.store.rows).toHaveLength(2);
      expect(t.store.rows.find(({ id }) => id === first)).toMatchObject({
        postcode: '4119',
        confirmedAt: START,
      });
    });

    it('stores nothing for an area that is open', async () => {
      const t = setUp(code);
      expect(await t.ask({ postcode: '4000' })).toEqual({ ok: true, value: 'open' });
      expect([t.store.rows, t.events, t.counters.counts.size]).toEqual([[], [], 0]);
    });

    it('names every wrong field at once and counts nothing', async () => {
      const t = setUp(code);
      expect(await t.ask({ email: 'x', postcode: '411', consentVersion: 'old' })).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'email', code: 'format' },
            { path: 'postcode', code: 'format' },
            { path: 'consentVersion', code: 'unknown' },
          ],
        },
      });
      expect(t.counters.counts.size).toBe(0);
    });

    it('takes a postcode that no area has', async () => {
      const t = setUp(code);
      expect(await t.ask({ postcode: '9999' })).toEqual({ ok: true, value: 'accepted' });
      expect(t.store.rows[0]).toMatchObject({ postcode: '9999' });
    });

    it('is not there in a Market without the list', async () => {
      const t = setUp(code);
      t.state.list = false;
      expect(await t.ask()).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
    });

    it('takes nobody while sellers cannot sign up, but the links of earlier mails work', async () => {
      const t = setUp(code);
      await t.ask();
      const token = t.tokenOf(t.store.rows[0]!.id);
      t.state.signUpOpen = false;
      expect(await t.ask()).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
      expect(t.store.rows).toHaveLength(1);
      expect(t.counters.total('waiting.origin')).toBe(1);
      expect(await t.confirm(token)).toMatchObject({ value: { state: 'on-list' } });
      expect(await t.leave(token)).toEqual({ ok: true, value: { left: true } });
    });

    it('counts the tags of one mailbox together, and keeps the address as it was typed', async () => {
      const t = setUp(code);
      for (let n = 0; n < 5; n += 1)
        await t.ask({ email: `canary+${n}@example.test`, origin: `192.0.2.${n}` });
      expect(t.store.rows.map(({ email }) => email)).toEqual(
        [0, 1, 2].map((n) => `canary+${n}@example.test`),
      );
    });

    it('mails one address three times a day and says nothing about it', async () => {
      const t = setUp(code);
      for (let n = 0; n < 5; n += 1)
        expect(await t.ask({ origin: `192.0.2.${n}` })).toEqual({ ok: true, value: 'accepted' });
      expect(t.store.rows).toHaveLength(3);
      // The two that sent no mail took nothing from the Market.
      expect(t.counters.total('waiting.market')).toBe(3);
    });

    it('refuses the eleventh request of one place, before it counts for an address', async () => {
      const t = setUp(code);
      for (let n = 0; n < 10; n += 1)
        expect((await t.ask({ email: `canary${n}@example.test` })).ok).toBe(true);
      expect(await t.ask({ email: 'canary-last@example.test' })).toEqual({
        ok: false,
        error: { code: 'request.throttled', retryAfterSeconds: 86_400 },
      });
      expect(t.counters.total('waiting.address')).toBe(10);
      expect(logged('sellers.request-area-waiting.origin-limit')).toBe(1);
    });

    it('stops at the budget of the Market, with an alert at 80%', async () => {
      const t = setUp(code);
      for (let n = 0; n < 500; n += 1)
        await t.ask({ email: `canary${n}@example.test`, origin: `place-${n}` });
      expect(logged('sellers.request-area-waiting.market-budget-80-percent')).toBe(1);
      expect(await t.ask({ email: 'canary-last@example.test', origin: 'place-last' })).toEqual({
        ok: false,
        error: { code: 'request.throttled', retryAfterSeconds: 86_400 },
      });
      expect(t.store.rows).toHaveLength(500);
      expect(logged('sellers.request-area-waiting.market-limit')).toBe(1);
    });

    it.each(['counters', 'store'] as const)('stores nothing when the %s fail', async (part) => {
      const t = setUp(code);
      t[part].down = true;
      expect(await t.ask()).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
      expect([t.store.rows, t.events]).toEqual([[], []]);
    });
  });

  describe('the mail that confirms', () => {
    it('goes to the address with a link that opens its entry', async () => {
      const t = setUp(code);
      await t.ask();
      const { id } = t.store.rows[0]!;
      expect(await t.send(id)).toEqual({ ok: true, value: { sent: true } });
      expect(t.sent).toHaveLength(1);
      expect(t.sent[0]).toMatchObject({ to: EMAIL, marketId: code });
      expect(t.sent[0]!.text).toContain(`https://shop.example/sell/waiting-list#${t.tokenOf(id)}`);
      expect(t.sent[0]!.text).toContain('4119');
    });

    it('is not sent for an entry that is gone, confirmed or over', async () => {
      const t = setUp(code);
      const confirmed = await t.join();
      await t.ask({ email: 'canary2@example.test' });
      const late = t.store.rows.at(-1)!.id;
      t.time.now = START.add({ hours: 48 });
      await t.leave(t.tokenOf(confirmed));
      const again = await t.join('canary3@example.test');
      for (const id of [confirmed, again, late])
        expect(await t.send(id)).toEqual({ ok: true, value: { sent: false } });
      expect(t.sent).toEqual([]);
    });

    it('is tried again when it could not be sent', async () => {
      const t = setUp(code);
      await t.ask();
      t.mail.before = () => {
        throw new Error('mail is down');
      };
      await expect(t.send(t.store.rows[0]!.id)).rejects.toThrow('mail is down');
    });
  });

  describe('the link', () => {
    it('shows, confirms and leaves', async () => {
      const t = setUp(code);
      await t.ask();
      const token = t.tokenOf(t.store.rows[0]!.id);
      const answer = (state: string) => ({ ok: true, value: { state, postcode: '4119' } });
      const gone = { ok: true, value: { state: 'gone' } };

      expect(await t.view(token)).toEqual(answer('waiting'));
      expect(t.store.rows[0]!.confirmedAt).toBeNull();
      t.time.now = START.add({ hours: 47 });
      expect(await t.confirm(token)).toEqual(answer('on-list'));
      t.time.now = START.add({ hours: 480 });
      expect(await t.confirm(token)).toEqual(answer('on-list'));
      expect(t.store.rows[0]!.confirmedAt).toEqual(START.add({ hours: 47 }));
      expect(await t.view(token)).toEqual(answer('on-list'));

      for (let n = 0; n < 2; n += 1)
        expect(await t.leave(token)).toEqual({ ok: true, value: { left: true } });
      expect(t.store.rows).toEqual([]);
      expect(await t.view(token)).toEqual(gone);
      expect(await t.confirm(token)).toEqual(gone);
    });

    it('confirms nothing after 48 hours and leaves the older place', async () => {
      const t = setUp(code);
      const first = await t.join();
      await t.ask({ postcode: '4120' });
      const token = t.tokenOf(t.store.rows.at(-1)!.id);
      t.time.now = START.add({ hours: 48 });
      expect(await t.view(token)).toEqual({ ok: true, value: { state: 'gone' } });
      expect(await t.confirm(token)).toEqual({ ok: true, value: { state: 'gone' } });
      expect(t.store.rows.find(({ id }) => id === first)?.confirmedAt).toEqual(START);
    });

    it('keeps one place per address: the newest confirmed one', async () => {
      const t = setUp(code);
      await t.join(EMAIL, '4119');
      const second = await t.join(EMAIL, '4120');
      expect(t.store.rows.map(({ id }) => id)).toEqual([second]);
    });

    it('tries once more when two are confirmed at one moment, and loses nothing after that', async () => {
      const t = setUp(code);
      const first = await t.join();
      await t.ask({ postcode: '4120' });
      const token = t.tokenOf(t.store.rows.at(-1)!.id);
      t.store.races = 2;
      expect(await t.confirm(token)).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
      expect(t.store.rows.map(({ id }) => id)).toContain(first);
      t.store.races = 1;
      expect(await t.confirm(token)).toMatchObject({ ok: true, value: { state: 'on-list' } });
      expect(t.store.rows).toHaveLength(1);
    });

    it('answers a made-up token as one that is gone', async () => {
      const t = setUp(code);
      await t.ask();
      for (const token of [undefined, 'x', `w1.${t.store.rows[0]!.id}.${'A'.repeat(43)}`]) {
        expect(await t.view(token)).toEqual({ ok: true, value: { state: 'gone' } });
        expect(await t.confirm(token)).toEqual({ ok: true, value: { state: 'gone' } });
        expect(await t.leave(token)).toEqual({ ok: true, value: { left: true } });
      }
      expect(t.store.rows).toHaveLength(1);
    });

    it('does not say "gone" when the list cannot be read', async () => {
      const t = setUp(code);
      await t.ask();
      const token = t.tokenOf(t.store.rows[0]!.id);
      t.store.down = true;
      const unavailable = { ok: false, error: { code: 'sellers.unavailable' } };
      expect(await t.view(token)).toEqual(unavailable);
      expect(await t.confirm(token)).toEqual(unavailable);
      expect(await t.leave(token)).toEqual(unavailable);
    });
  });

  describe('the clean-up', () => {
    it('deletes what nobody confirmed in 48 hours and what waited longer than the rule', async () => {
      const t = setUp(code);
      const kept = await t.join();
      await t.ask({ email: 'canary2@example.test' });
      t.time.now = START.add({ hours: 47 });
      expect(await t.purge()).toEqual({ ok: true, value: { unconfirmed: 0, expired: 0 } });
      t.time.now = START.add({ hours: 48 });
      expect(await t.purge()).toEqual({ ok: true, value: { unconfirmed: 1, expired: 0 } });
      expect(t.store.rows.map(({ id }) => id)).toEqual([kept]);
      t.time.now = Temporal.Instant.from('2027-12-26T01:00:00Z');
      expect(await t.purge()).toEqual({ ok: true, value: { unconfirmed: 0, expired: 0 } });
      t.time.now = Temporal.Instant.from('2027-12-26T01:00:01Z');
      expect(await t.purge()).toEqual({ ok: true, value: { unconfirmed: 0, expired: 1 } });
      expect(t.store.rows).toEqual([]);
    });

    it('deletes no confirmed address while the rule is on hold', async () => {
      const t = setUp(code);
      await t.join();
      await t.ask({ email: 'canary2@example.test' });
      t.time.now = Temporal.Instant.from('2036-12-26T01:00:00Z');
      t.state.months = null;
      expect(await t.purge()).toEqual({ ok: true, value: { unconfirmed: 1, expired: 0 } });
      expect(t.store.rows).toHaveLength(1);
    });

    it('goes on batch by batch and asks for the rule before each', async () => {
      const t = setUp(code);
      for (let n = 0; n < 60; n += 1) await t.join(`canary${n}@example.test`);
      t.time.now = Temporal.Instant.from('2036-12-26T01:00:00Z');
      expect(await t.purge()).toMatchObject({ value: { expired: 60 } });
      expect(t.state.asked).toBe(2);
    });
  });

  describe('the mail that the area is open', () => {
    const open = (t: ReturnType<typeof setUp>) =>
      t.areas.set('4119', { code: 'south', sellerOnboardingEnabled: true });

    it('goes once to everybody who confirmed there, and deletes their addresses', async () => {
      const t = setUp(code);
      await t.join('canary1@example.test');
      await t.join('canary2@example.test');
      const elsewhere = await t.join('canary3@example.test', '4120');
      await t.ask({ email: 'canary4@example.test', origin: 'x' });
      const unconfirmed = t.store.rows.at(-1)!.id;
      expect(await t.notify()).toEqual({ ok: true, value: { mailed: 0, failed: 0, givenUp: 0 } });

      open(t);
      expect(await t.notify()).toEqual({ ok: true, value: { mailed: 2, failed: 0, givenUp: 0 } });
      expect(t.sent.map(({ to }) => to)).toEqual(['canary1@example.test', 'canary2@example.test']);
      expect(t.sent[0]!.text).toContain('https://shop.example/sell');
      expect(t.store.rows.map(({ id }) => id)).toEqual([elsewhere, unconfirmed]);
      expect(await t.notify()).toMatchObject({ value: { mailed: 0 } });
      expect(t.sent).toHaveLength(2);
    });

    it('waits while sellers cannot sign up in the Market', async () => {
      const t = setUp(code);
      await t.join();
      open(t);
      t.state.signUpOpen = false;
      expect(await t.notify()).toMatchObject({ value: { mailed: 0 } });
      t.state.signUpOpen = true;
      expect(await t.notify()).toMatchObject({ value: { mailed: 1 } });
    });

    it('reaches a postcode that came into an open area later', async () => {
      const t = setUp(code);
      await t.join(EMAIL, '9999');
      t.areas.set('9999', { code: 'centre', sellerOnboardingEnabled: true });
      expect(await t.notify()).toMatchObject({ value: { mailed: 1 } });
    });

    it('tries a mail that failed again later, six times, then deletes the address', async () => {
      const t = setUp(code);
      await t.join('canary-bad@example.test');
      await t.join('canary-good@example.test');
      open(t);
      t.mail.before = ({ to }) => {
        if (to.includes('bad')) throw new Error('refused');
      };
      expect(await t.notify()).toEqual({ ok: true, value: { mailed: 1, failed: 1, givenUp: 0 } });
      expect(await t.notify()).toEqual({ ok: true, value: { mailed: 0, failed: 0, givenUp: 0 } });
      let failed = 1;
      for (let hour = 1; hour <= 8 * 24; hour += 1) {
        t.time.now = START.add({ hours: hour });
        const run = await t.notify();
        if (run.ok) failed += run.value.failed;
      }
      expect(failed).toBe(6);
      expect(t.store.rows).toEqual([]);
      expect(logged('sellers.notify-opened-areas.given-up')).toBe(1);
    });

    it('mails a person once when two runs meet, and nobody who left meanwhile', async () => {
      const t = setUp(code);
      await t.join('canary1@example.test');
      const leaver = await t.join('canary2@example.test');
      open(t);
      const second: unknown[] = [];
      t.mail.before = async () => {
        // While the first mail goes out: the other person leaves, and another node runs the job.
        t.store.rows = t.store.rows.filter(({ id }) => id !== leaver);
        second.push(await t.notify());
      };
      expect(await t.notify()).toMatchObject({ value: { mailed: 1, failed: 0 } });
      expect(second).toEqual([{ ok: true, value: { mailed: 0, failed: 0, givenUp: 0 } }]);
      expect(t.sent.map(({ to }) => to)).toEqual(['canary1@example.test']);
    });
  });

  it('runs its jobs for the system only', async () => {
    const t = setUp(code);
    const denied = { ok: false, error: { code: 'access.denied' } };
    expect(await t.purge(t.visitor)).toEqual(denied);
    expect(await t.notify(t.visitor)).toEqual(denied);
  });
});
