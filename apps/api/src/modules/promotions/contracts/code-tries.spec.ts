import {
  CODE_TRIES_PER_ACCOUNT,
  CODE_TRIES_PER_ORIGIN,
  openCodeTry,
  type CodeTryCounters,
} from './code-tries';

// The shared limit on wrong discount codes: per account and per client origin, counted before the
// code is looked at and given back when it was not a wrong guess.

class Counters implements CodeTryCounters {
  readonly counts = new Map<string, number>();
  backFails = false;
  count(subject: string) {
    const count = (this.counts.get(subject) ?? 0) + 1;
    this.counts.set(subject, count);
    return Promise.resolve({ count, retryAfterSeconds: subject.includes('origin') ? 60 : 90 });
  }
  giveBack(subject: string) {
    if (this.backFails) return Promise.reject(new Error('counter down'));
    this.counts.set(subject, (this.counts.get(subject) ?? 0) - 1);
    return Promise.resolve();
  }
}

const who = (accountId: string, origin: string | null = '203.0.113.9', marketId = 'AU') => ({
  marketId,
  accountId,
  origin,
});

async function guess(counters: Counters, by: ReturnType<typeof who>, wrong = true) {
  const attempt = await openCodeTry(counters, by);
  if (attempt.kind === 'open') await attempt.settle(wrong);
  return attempt.kind;
}

describe('openCodeTry', () => {
  it('stops an account at its limit, whatever the code, and only that account', async () => {
    const counters = new Counters();
    for (let n = 0; n < CODE_TRIES_PER_ACCOUNT; n += 1) {
      expect(await guess(counters, who('a'))).toBe('open');
    }

    expect(await openCodeTry(counters, who('a'))).toEqual({
      kind: 'throttled',
      retryAfterSeconds: 90,
    });
    expect(await guess(counters, who('b'))).toBe('open');
    // The same account id in another Market has its own count.
    expect(await guess(counters, who('a', '203.0.113.9', 'ZZ'))).toBe('open');
  });

  it('stops a client origin at its limit over all of its accounts', async () => {
    const counters = new Counters();
    for (let n = 0; n < CODE_TRIES_PER_ORIGIN; n += 1) {
      expect(await guess(counters, who(`account-${Math.floor(n / 5)}`))).toBe('open');
    }

    expect(await openCodeTry(counters, who('fresh'))).toEqual({
      kind: 'throttled',
      retryAfterSeconds: 60,
    });
    // The refused try is not held against the account, which may try from elsewhere.
    expect(counters.counts.get('discount-code:AU:fresh')).toBe(0);
    expect(await guess(counters, who('fresh', '198.51.100.7'))).toBe('open');
  });

  it('does not use up the allowance of an address on an account that is already stopped', async () => {
    const counters = new Counters();
    for (let n = 0; n < CODE_TRIES_PER_ACCOUNT + 25; n += 1) await guess(counters, who('a'));

    expect(counters.counts.get('discount-code-origin:AU:203.0.113.9')).toBe(CODE_TRIES_PER_ACCOUNT);
  });

  it('never throttles a code that works, however often the cart is priced', async () => {
    const counters = new Counters();
    for (let n = 0; n < 100; n += 1) expect(await guess(counters, who('a'), false)).toBe('open');

    expect([...counters.counts.values()]).toEqual([0, 0]);
  });

  it('counts the codes of a friend’s invite apart from discount codes', async () => {
    const counters = new Counters();
    const friendCode = () => openCodeTry(counters, who('a'), 'friend-code');
    for (let n = 0; n < CODE_TRIES_PER_ACCOUNT; n += 1)
      expect((await friendCode()).kind).toBe('open');

    expect((await friendCode()).kind).toBe('throttled');
    expect(await guess(counters, who('a'))).toBe('open');
  });

  it('lets no burst of requests at the same moment past the limit', async () => {
    const counters = new Counters();

    const answers = await Promise.all(
      Array.from({ length: 40 }, () => openCodeTry(counters, who('a'))),
    );

    expect(answers.filter((answer) => answer.kind === 'open')).toHaveLength(CODE_TRIES_PER_ACCOUNT);
  });

  it('counts requests without a known origin together, never without a limit', async () => {
    const counters = new Counters();
    for (let n = 0; n < CODE_TRIES_PER_ORIGIN; n += 1) await guess(counters, who(`a${n}`, null));

    expect(await guess(counters, who('b', null))).toBe('throttled');
  });

  it('fails closed on a counter that cannot be read, and keeps the try when it cannot be given back', async () => {
    const counters = new Counters();
    counters.backFails = true;
    expect(await guess(counters, who('a'), false)).toBe('open');
    expect(counters.counts.get('discount-code:AU:a')).toBe(1);

    await expect(
      openCodeTry(
        { ...counters, count: () => Promise.reject(new Error('down')) } as never,
        who('a'),
      ),
    ).rejects.toThrow('down');
  });
});
