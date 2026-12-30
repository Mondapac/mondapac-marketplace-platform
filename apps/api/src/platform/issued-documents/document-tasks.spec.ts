import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../test/support/pricing-fakes';
import { issueDueDocuments, type DocumentTasks } from './document-tasks';

interface Task {
  readonly id: number;
  readonly attempts: number;
}

describe('issueDueDocuments', () => {
  const market = testMarketContext('ZZ', 'default');
  let clock: FixedClock;
  let waiting: Task[];
  let done: number[];
  const run = (over: Partial<DocumentTasks<Task, 'refused'>> = {}) =>
    issueDueDocuments<Task, 'refused'>({ unitOfWork: new FakeUnitOfWork(), clock }, market, {
      findDue: (_now, limit) => Promise.resolve(waiting.splice(0, limit)),
      issueOne: ({ id }) => {
        done.push(id);
        return Promise.resolve('issued');
      },
      countRefusal: ({ attempts }) => Promise.resolve(attempts + 1),
      unavailable: 'refused',
      ...over,
    });
  beforeEach(() => {
    clock = new FixedClock(Temporal.Instant.from('2026-12-30T00:00:00Z'));
    waiting = Array.from({ length: 45 }, (_, id) => ({ id, attempts: 0 }));
    done = [];
  });

  it('goes on batch by batch while the documents stay open', async () => {
    expect(await run({ stillOpen: () => Promise.resolve(true) })).toMatchObject({
      value: { issued: 45 },
    });
  });

  it('stops before the next batch once they were closed', async () => {
    expect(await run({ stillOpen: () => Promise.resolve(false) })).toMatchObject({
      value: { issued: 20 },
    });
  });

  it('reports what it did when it cannot ask whether they are open', async () => {
    const stillOpen = () => Promise.reject(new Error('no answer'));
    expect(await run({ stillOpen })).toMatchObject({ value: { issued: 20 } });
  });

  it('starts no task after 45 seconds: the next run goes on', async () => {
    const slow = await run({
      issueOne: () => {
        clock.advance(Temporal.Duration.from({ seconds: 20 }));
        return Promise.resolve('issued');
      },
    });
    expect(slow).toMatchObject({ value: { issued: 3 } });
  });

  it('goes on when a refusal cannot be counted, because another worker holds the task', async () => {
    waiting.length = 2;
    const locked = () => Promise.reject(new Error('lock timeout'));
    const result = await run({
      issueOne: ({ id }) => Promise.resolve(id === 0 ? 'refused' : 'issued'),
      countRefusal: locked,
    });
    expect(result).toMatchObject({
      value: { issued: 1, failed: [{ task: { id: 0 }, code: 'refused' }], stuck: [] },
    });
  });
});
