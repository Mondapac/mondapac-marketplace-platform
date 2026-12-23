import type { CallContext } from '@mondapac/shared-kernel';
import { StorefrontPageScheduleCancelled } from '../domain/audit';
import type { PageRecord, Stamp } from './ports/page.repository';
import type { ScheduleRecord } from './ports/page-schedule.repository';
import type { StorefrontDependencies } from './storefront-dependencies';

// Cancelling a page's schedule inside the caller's write unit, under the page's row lock (page
// editor PR 4.1). Its own file so the page flow (a publish now that cancels it, an archive) and the
// schedule flow share it without importing each other.

/**
 * Cancels a waiting schedule, or the automatic return of a live one. The schedule row is locked
 * and re-read, so a worker step that ran first (it locks the page first too) is seen: a schedule
 * no longer active is left as it is. Audited. Answers whether it cancelled.
 */
export async function cancelScheduleInUnit(
  deps: StorefrontDependencies,
  context: CallContext,
  page: Pick<PageRecord, 'id'>,
  schedule: Pick<ScheduleRecord, 'id'>,
  stamp: Stamp,
): Promise<boolean> {
  if (deps.schedules === undefined) return false;
  const row = await deps.schedules.lock(context.market, schedule.id);
  if (row === null || row.pageId !== page.id) return false;
  if (row.state !== 'scheduled' && row.state !== 'live') return false;
  await deps.schedules.update(
    context.market,
    row.id,
    { state: 'cancelled', finishedAt: stamp.at },
    { at: stamp.at, by: stamp.by },
  );
  await deps.audit.record(
    context,
    StorefrontPageScheduleCancelled.entry(page.id, {
      after: { step: row.state === 'scheduled' ? 'publish' : 'return' },
    }),
  );
  return true;
}
