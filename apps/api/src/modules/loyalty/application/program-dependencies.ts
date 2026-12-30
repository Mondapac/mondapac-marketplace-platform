import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDenied, StepUpProofConsumer } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { FieldIssue } from '../domain/rewards';
import type { ActivityRepository } from './ports/activity.repository';
import type { ProgramLimitsPolicy } from './ports/loyalty-policy';
import type { NoticePeriod } from './ports/notice-period';
import type { ProgramPeers } from './ports/program-peers';
import type { ProgramRepository } from './ports/program.repository';
import type { RedemptionRepository } from './ports/redemption.repository';

/** What the admin side of the points program needs (marketing plan PR 6.2). */
export interface ProgramDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly programs: ProgramRepository;
  readonly redemptions: RedemptionRepository;
  readonly activities: Pick<ActivityRepository, 'givenIn'>;
  readonly peers: ProgramPeers;
  readonly policy: ProgramLimitsPolicy;
  readonly notice: NoticePeriod;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** Every refusal of the admin side; the HTTP status of each is in presentation. */
export type ProgramFailure =
  | AccessDenied
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  /** The Market configures no points program, or its plans or days of notice cannot be read now. */
  | { readonly code: 'loyalty.unavailable' }
  /** Someone else published, cancelled or renamed since the caller read it. */
  | { readonly code: 'loyalty.program-changed' }
  /** One change already waits to start: cancel it, or publish after it began. */
  | { readonly code: 'loyalty.change-scheduled' }
  /** Nothing is published before the points have a name. */
  | { readonly code: 'loyalty.name-missing' }
  /** The change takes something away, and this Market does not yet tell buyers about it. */
  | { readonly code: 'loyalty.loss-notice-off' }
  /** This version does not wait to start. */
  | { readonly code: 'loyalty.not-scheduled' };
