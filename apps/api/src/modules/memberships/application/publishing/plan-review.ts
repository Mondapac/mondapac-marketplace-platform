import type { Temporal } from '@mondapac/shared-kernel';
import type {
  ChangeReviewValues,
  RecordedRequest,
} from '../../../../platform/change-review/change-review';
import type { VersionChange } from '../../domain/evaluation/version-changes';
import type { ProgramStatus } from '../../domain/programs';
import type { ScheduleRecord } from '../ports/plan-schedules.repository';

// Admin Inbox › System requests, area money: a publish that lowers a condition, raises a benefit or
// changes a price or a rate, and turning a program on, are looked at by a second person. As every
// change of that area (owner decision of 15 Nov 2026) it takes effect at once and is reviewed after;
// a rejected or withdrawn one is put back by `plan-reverters.ts`.

export const MEMBERSHIPS_REVIEW_AREA = 'money';
/** The subject is the plan. */
export const PLAN_PUBLISH_SUBJECT_KIND = 'memberships.plan-publish';
/** The subject is the program; values `{ status }`. */
export const PROGRAM_STATUS_SUBJECT_KIND = 'memberships.program-status';

/** The most changed parts a request names. */
const MAX_NAMED = 30;

/** What the reviewer sees; the reverter reads `number` and `scheduleId`. */
export const publishValues = (
  before: number | null,
  live: { readonly number: number; readonly publishedAt: Temporal.Instant } | null,
  schedule: ScheduleRecord | null,
  changes: readonly VersionChange[],
): { readonly before: ChangeReviewValues; readonly after: ChangeReviewValues } => ({
  before: { number: before },
  after: {
    number: live?.number ?? null,
    scheduleId: schedule?.id ?? null,
    startsAt: (schedule?.startsAt ?? live?.publishedAt)?.toString() ?? null,
    endsAt: schedule?.endsAt?.toString() ?? null,
    changes: changes
      .slice(0, MAX_NAMED)
      .map(({ part, key }) => (key === null ? part : `${part}.${key}`)),
  },
});

/** `versions`: what goes live with the program, as `<plan key> <number>`. */
export const statusValues = (
  status: ProgramStatus,
  versions?: readonly string[],
): ChangeReviewValues => (versions === undefined ? { status } : { status, versions });

export type RequestRef = Pick<RecordedRequest, 'id' | 'number'>;

export const requestRef = (request: RecordedRequest | null): RequestRef | null =>
  request === null ? null : { id: request.id, number: request.number };
