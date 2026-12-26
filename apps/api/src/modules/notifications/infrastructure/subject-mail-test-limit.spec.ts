import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import { SubjectMailTestLimit } from './subject-mail-test-limit';

const account = (n: number): Id<'Account'> => {
  const parsed = parseId<'Account'>(`01990000-0000-7000-8000-${String(n).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};

it('lets twenty tests an hour go for each admin and Market, apart from the campaign samples', async () => {
  const counts = new Map<string, number>();
  const counters: Pick<SubjectRateLimits, 'count'> = {
    count: (limit, subject) => {
      const key = `${limit}|${subject}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return Promise.resolve({ count: counts.get(key)!, retryAfterSeconds: 900 });
    },
  };
  const limit = new SubjectMailTestLimit(counters);
  const au = testMarketContext('AU', 'default');
  for (let sent = 0; sent < 20; sent += 1) expect(await limit.take(au, account(1))).toBeNull();
  expect(await limit.take(au, account(1))).toBe(900);
  expect(await limit.take(au, account(2))).toBeNull();
  expect(await limit.take(testMarketContext('ZZ', 'default'), account(1))).toBeNull();
  // A campaign's sample is counted under `<market>:<account>` in the same class.
  expect([...counts.keys()]).not.toContain(`campaign-email-sample|AU:${account(1)}`);
});

it('fails when the count cannot be read, so nothing is sent', async () => {
  const limit = new SubjectMailTestLimit({ count: () => Promise.reject(new Error('down')) });
  await expect(limit.take(testMarketContext('AU', 'default'), account(1))).rejects.toThrow('down');
});
