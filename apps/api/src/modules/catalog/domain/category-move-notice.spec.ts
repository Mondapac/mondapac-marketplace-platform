import { Temporal } from '@mondapac/shared-kernel';
import { MAX_MOVE_NOTICE_ATTEMPTS, moveNoticeRetryAt } from './category-move-notice';

describe('moveNoticeRetryAt', () => {
  const now = Temporal.Instant.from('2026-11-11T00:00:00Z');
  it('backs off 5, 10, 20, 40 minutes and gives up at the last attempt', () => {
    const waits = [0, 1, 2, 3].map((sofar) =>
      moveNoticeRetryAt(sofar, now)!.since(now).total({ unit: 'minutes' }),
    );
    expect(waits).toEqual([5, 10, 20, 40]);
    expect(moveNoticeRetryAt(MAX_MOVE_NOTICE_ATTEMPTS - 1, now)).toBeNull();
    expect(moveNoticeRetryAt(MAX_MOVE_NOTICE_ATTEMPTS + 3, now)).toBeNull();
  });
});
