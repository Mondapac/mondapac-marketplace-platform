import type { SystemRequestRecorder } from '../../../../platform/change-review/change-review';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { NoticePeriod } from '../ports/notice-period';
import type { PlanSchedulesRepository } from '../ports/plan-schedules.repository';

/** What publishing needs beside the shared ports of the module. */
export interface PublishingDependencies extends MembershipsDependencies {
  readonly schedules: PlanSchedulesRepository;
  /** How many days before a worse change its members are told. */
  readonly notice: NoticePeriod;
  /** Opens the review of a change by a second person (Admin Inbox › System requests). */
  readonly review: SystemRequestRecorder;
}
