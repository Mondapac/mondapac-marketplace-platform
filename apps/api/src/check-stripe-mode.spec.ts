import type { LoggerService } from '@nestjs/common';
import { ACCOUNT_TRIES, stripeModeAccepted } from './check-stripe-mode';
import type { DatabaseProbe } from './platform/persistence/database-probe';

type StripeServerMode = NonNullable<Awaited<ReturnType<DatabaseProbe['stripeServerMode']>>>;

const ACCOUNT = 'acct_PLATFORM0001';
const KEY = 'rk_live_NEVERLOGGED0001';
const LIVE = { stripeLiveMode: true, stripeAccountId: ACCOUNT, stripeSecretKey: KEY };
const TEST = { stripeLiveMode: false, stripeAccountId: null, stripeSecretKey: null };

const account = (id: string) => new Response(JSON.stringify({ object: 'account', id }));

function setUp(stored: StripeServerMode | null, answers: (() => Response)[] = []) {
  let row = stored;
  const lines: string[] = [];
  const note = (level: string) => (message: unknown) =>
    void lines.push(`${level} ${String(message)}`);
  const logger = { log: note('log'), warn: note('warn'), error: note('error') } as LoggerService;
  const fetch = jest.fn(() => {
    const next = answers.length > 1 ? answers.shift()! : answers[0];
    return next === undefined
      ? Promise.reject(new Error(`no network ${KEY}`))
      : Promise.resolve(next());
  });
  const probe = {
    stripeServerMode: () => Promise.resolve(row),
    recordStripeServerMode: jest.fn((written: StripeServerMode) => {
      row ??= written;
      return Promise.resolve();
    }),
  };
  const start = (config: Parameters<typeof stripeModeAccepted>[1]) =>
    stripeModeAccepted(probe, config, logger, { fetch, pause: () => Promise.resolve() });
  return { start, probe, fetch, lines, row: () => row, take: (to: StripeServerMode) => (row = to) };
}

describe('stripeModeAccepted', () => {
  it('marks a new database at the first start in test mode, and asks Stripe nothing', async () => {
    const { start, row, fetch, probe } = setUp(null);
    await expect(start({ ...TEST, stripeSecretKey: 'sk_test_x' })).resolves.toBe(true);
    expect(row()).toEqual({ mode: 'test', accountId: null });
    await expect(start(TEST)).resolves.toBe(true);
    expect(probe.recordStripeServerMode).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('marks a new database live only after Stripe named the account', async () => {
    const { start, row } = setUp(null, [() => account(ACCOUNT)]);
    await expect(start(LIVE)).resolves.toBe(true);
    expect(row()).toEqual({ mode: 'live', accountId: ACCOUNT });
    await expect(start(LIVE)).resolves.toBe(true);
  });

  it.each([
    [
      'a live server on a test database',
      { mode: 'test', accountId: null },
      LIVE,
      'belongs to test mode',
    ],
    [
      'a test server on a live database',
      { mode: 'live', accountId: ACCOUNT },
      TEST,
      'belongs to live mode',
    ],
    [
      'a live server set to another account',
      { mode: 'live', accountId: 'acct_ANOTHER00001' },
      LIVE,
      'not the account this database belongs to',
    ],
  ] as const)('refuses %s, and asks Stripe nothing', async (_name, stored, config, reason) => {
    const { start, fetch, lines } = setUp(stored, [() => account(ACCOUNT)]);
    await expect(start(config)).resolves.toBe(false);
    expect(lines).toEqual([expect.stringContaining(reason)]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['of another account', () => account('acct_ANOTHER00001'), 'belongs to another account', 1],
    ['that may not read its account', () => new Response('{}', { status: 403 }), 'has no right', 1],
    [
      'Stripe says nothing about',
      () => new Response('{}', { status: 500 }),
      'did not say',
      ACCOUNT_TRIES,
    ],
    ['answered with something else', () => new Response('<html>'), 'did not say', ACCOUNT_TRIES],
  ])('refuses a live key %s, and marks nothing', async (_name, answer, reason, calls) => {
    const { start, row, fetch, lines } = setUp(null, [answer]);
    await expect(start(LIVE)).resolves.toBe(false);
    expect(row()).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(calls);
    expect(lines).toEqual([expect.stringContaining(reason)]);
  });

  it('asks again while Stripe does not answer, and never logs the key', async () => {
    const down = () => new Response('', { status: 503 });
    const again = setUp(null, [down, down, () => account(ACCOUNT)]);
    await expect(again.start(LIVE)).resolves.toBe(true);
    const never = setUp(null);
    await expect(never.start(LIVE)).resolves.toBe(false);
    expect([...again.lines, ...never.lines].join()).not.toContain(KEY);
  });

  it('starts without taking payments when there is no key or Stripe cancelled it', async () => {
    const none = setUp(null);
    await expect(none.start({ ...LIVE, stripeSecretKey: null })).resolves.toBe(true);
    const cancelled = setUp(null, [() => new Response('{}', { status: 401 })]);
    await expect(cancelled.start(LIVE)).resolves.toBe(true);
    // Neither says whose database it is.
    expect([none.row(), cancelled.row()]).toEqual([null, null]);
    expect(cancelled.lines).toEqual([expect.stringContaining('Stripe refuses')]);
    expect(cancelled.fetch).toHaveBeenCalledTimes(ACCOUNT_TRIES);
  });

  it('does not take one odd refusal of the key for its end', async () => {
    const refused = () => new Response('{}', { status: 401 });
    const down = () => new Response('', { status: 503 });
    const once = setUp(null, [refused, () => account(ACCOUNT)]);
    await expect(once.start(LIVE)).resolves.toBe(true);
    expect(once.row()).toEqual({ mode: 'live', accountId: ACCOUNT });
    for (const answers of [
      [down, refused],
      [refused, down, refused],
    ]) {
      const mixed = setUp(null, answers);
      await expect(mixed.start(LIVE)).resolves.toBe(false);
      expect(mixed.lines).toEqual([expect.stringContaining('did not say')]);
    }
  });

  it('refuses when another process marked the database with the other mode meanwhile', async () => {
    const { start, probe, take } = setUp(null);
    probe.recordStripeServerMode.mockImplementationOnce(() => {
      take({ mode: 'live', accountId: ACCOUNT });
      return Promise.resolve();
    });
    await expect(start(TEST)).resolves.toBe(false);
  });
});
