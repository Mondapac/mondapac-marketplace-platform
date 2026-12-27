import { ApiProperty } from '@nestjs/swagger';
import type { CompareView } from '../application/use-cases/compare-plan-versions.use-case';
import type { EstimateView } from '../application/use-cases/estimate-plan.use-case';
import type { PlanVersionsView } from '../application/use-cases/list-plan-versions.use-case';
import type { ProgramStatusResult } from '../application/use-cases/change-program-status.use-case';
import type { PublishCheckView } from '../application/use-cases/check-plan-publish.use-case';
import type { PublishPlanResult } from '../application/use-cases/publish-plan.use-case';
import type { PublishConflict } from '../domain/evaluation/publish-conflicts';
import { CHANGE_PARTS, type VersionChange } from '../domain/evaluation/version-changes';
import type { PlanEstimate } from '../domain/plan-estimate';
import { SCHEDULE_STATES } from '../domain/plan-schedule';
import { PROGRAM_STATUSES } from '../domain/programs';

// The HTTP shapes of publishing plans (build PR 0.4).

type Schedule = NonNullable<PlanVersionsView['schedule']>;

const DATE = { format: 'date-time' } as const;
const NULLABLE_DATE = { type: String, nullable: true, format: 'date-time' } as const;
const NULLABLE_NUMBER = { type: Number, nullable: true } as const;
const LOCAL = {
  type: String,
  nullable: true,
  required: false,
  example: '2027-02-01T00:00',
} as const;

export class PlanScheduleBody {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: SCHEDULE_STATES.filter((state) => state !== 'closed') }) state!: string;
  @ApiProperty(DATE) startsAt!: string;
  @ApiProperty(NULLABLE_DATE) endsAt!: string | null;
  @ApiProperty({ ...NULLABLE_NUMBER, description: 'The version it returns to' })
  baseNumber!: number | null;
  @ApiProperty(NULLABLE_NUMBER) publishedNumber!: number | null;
  @ApiProperty() reason!: string;
  @ApiProperty() applyNowToMembers!: boolean;
  @ApiProperty({ description: 'The frozen version, to compare it' }) versionId!: string;
}

export const scheduleBody = (schedule: Schedule | null): PlanScheduleBody | null =>
  schedule === null
    ? null
    : {
        id: schedule.id,
        state: schedule.state,
        startsAt: schedule.startsAt.toString(),
        endsAt: schedule.endsAt?.toString() ?? null,
        baseNumber: schedule.baseNumber,
        publishedNumber: schedule.publishedNumber,
        reason: schedule.reason,
        applyNowToMembers: schedule.appliesToMembers,
        versionId: schedule.planVersionId,
      };

export class VersionChangeBody {
  @ApiProperty({ enum: CHANGE_PARTS }) part!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Field, benefit key or offer' })
  key!: string | null;
  @ApiProperty({ type: Object, nullable: true }) before!: unknown;
  @ApiProperty({ type: Object, nullable: true }) after!: unknown;
  @ApiProperty({ description: 'Something in it is better for members' }) better!: boolean;
  @ApiProperty({ description: 'Something in it is worse for members' }) worse!: boolean;
}

const changeBody = ({ part, key, before, after, better, worse }: VersionChange) => ({
  part,
  key,
  before,
  after,
  better,
  worse,
});

export class PlanConflictBody {
  @ApiProperty() code!: string;
  @ApiProperty({ description: 'False: a warning, the publish goes on' }) blocking!: boolean;
  @ApiProperty({ type: String, nullable: true }) planId!: string | null;
  @ApiProperty({ type: String, required: false }) otherPlanId?: string;
  @ApiProperty({ type: String, required: false }) path?: string;
}

export class PublishCheckBody {
  @ApiProperty() draftVersion!: number;
  @ApiProperty(NULLABLE_NUMBER) baseNumber!: number | null;
  @ApiProperty({ description: 'Another version went live after the draft was made' })
  draftIsOld!: boolean;
  @ApiProperty({ type: [PlanConflictBody] }) conflicts!: PublishConflict[];
  @ApiProperty({ type: [VersionChangeBody] }) changes!: VersionChangeBody[];
  @ApiProperty({ description: 'Members counted on the plan' }) members!: number;
  @ApiProperty({ description: 'The default plan of a program that is on: everyone else has it' })
  everyoneElse!: boolean;
  @ApiProperty({ ...NULLABLE_DATE, description: 'Null: it may start now' })
  earliestStart!: string | null;
  @ApiProperty({ description: 'Days members are told before (the law and tax rule `plan-notice`)' })
  noticeDays!: number;
  @ApiProperty({ example: 'Australia/Brisbane' }) timeZone!: string;
  @ApiProperty() canApplyToMembers!: boolean;
  @ApiProperty({ description: 'A second person reviews it in System requests' })
  reviewed!: boolean;
  @ApiProperty({ type: PlanScheduleBody, nullable: true }) schedule!: PlanScheduleBody | null;
}

export const publishCheckBody = (view: PublishCheckView): PublishCheckBody => ({
  draftVersion: view.draftVersion,
  baseNumber: view.baseNumber,
  draftIsOld: view.draftIsOld,
  conflicts: [...view.conflicts],
  changes: view.changes.map(changeBody),
  members: view.members.count,
  everyoneElse: view.members.everyoneElse,
  earliestStart: view.earliestStart?.toString({ smallestUnit: 'second' }) ?? null,
  noticeDays: view.noticeDays,
  timeZone: view.timeZone,
  canApplyToMembers: view.canApplyToMembers,
  reviewed: view.reviewed,
  schedule: scheduleBody(view.openSchedule),
});

export class PublishPlanRequest {
  @ApiProperty({ description: 'draft.version the admin reviewed' }) draftVersion!: number;
  @ApiProperty({ ...LOCAL, description: "In the program's zone; null: now" })
  startsAt?: string | null;
  @ApiProperty({ ...LOCAL, description: 'When the version before it goes back up; null: never' })
  endsAt?: string | null;
  @ApiProperty({ maxLength: 500 }) reason!: string;
  @ApiProperty({
    required: false,
    default: false,
    description: 'Members of an older version get its benefits at once; only when not worse',
  })
  applyNowToMembers?: boolean;
}

export class SystemRequestRefBody {
  @ApiProperty() id!: string;
  @ApiProperty() number!: number;
}

export class PublishPlanBody {
  @ApiProperty({ ...NULLABLE_NUMBER, description: 'Null: it waits for its start' })
  publishedNumber!: number | null;
  @ApiProperty({ type: PlanScheduleBody, nullable: true }) schedule!: PlanScheduleBody | null;
  @ApiProperty({ type: SystemRequestRefBody, nullable: true })
  request!: SystemRequestRefBody | null;
}

export const publishPlanBody = (result: PublishPlanResult): PublishPlanBody => ({
  publishedNumber: result.publishedNumber,
  schedule: scheduleBody(result.schedule),
  request: result.request,
});

export class CancelScheduleRequest {
  @ApiProperty() scheduleId!: string;
}

export class PlanVersionSummaryBody {
  @ApiProperty() id!: string;
  @ApiProperty() number!: number;
  @ApiProperty(DATE) publishedAt!: string;
  @ApiProperty({ type: String, nullable: true }) publishedByAccountId!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty() applyNowToMembers!: boolean;
}

export class PlanVersionsBody {
  @ApiProperty() planId!: string;
  @ApiProperty() programId!: string;
  @ApiProperty(NULLABLE_NUMBER) liveNumber!: number | null;
  @ApiProperty({ type: String, nullable: true }) draftId!: string | null;
  @ApiProperty({ description: '0 when the plan has no draft' }) draftVersion!: number;
  @ApiProperty({ type: [PlanVersionSummaryBody], description: 'Newest first, 50 at most' })
  versions!: PlanVersionSummaryBody[];
  @ApiProperty({ type: PlanScheduleBody, nullable: true }) schedule!: PlanScheduleBody | null;
}

export const planVersionsBody = (view: PlanVersionsView): PlanVersionsBody => ({
  planId: view.plan.id,
  programId: view.plan.programId,
  liveNumber: view.plan.live?.number ?? null,
  draftId: view.plan.draft?.id ?? null,
  draftVersion: view.plan.draft?.revision ?? 0,
  versions: view.versions.map((version) => ({
    id: version.id,
    number: version.number,
    publishedAt: version.publishedAt.toString(),
    publishedByAccountId: version.publishedBy,
    reason: version.reason,
    applyNowToMembers: version.appliesToMembers,
  })),
  schedule: scheduleBody(view.schedule),
});

export class ComparedVersionBody {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['draft', 'scheduled', 'published'] }) state!: string;
  @ApiProperty(NULLABLE_NUMBER) number!: number | null;
}

export class CompareVersionsBody {
  @ApiProperty() planId!: string;
  @ApiProperty({ type: ComparedVersionBody }) a!: ComparedVersionBody;
  @ApiProperty({ type: ComparedVersionBody }) b!: ComparedVersionBody;
  @ApiProperty({ type: [VersionChangeBody], description: 'From a to b' })
  changes!: VersionChangeBody[];
}

export const compareVersionsBody = ({ a, b, changes }: CompareView): CompareVersionsBody => ({
  planId: a.planId,
  a: { id: a.id, state: a.state, number: a.number },
  b: { id: b.id, state: b.state, number: b.number },
  changes: changes.map(changeBody),
});

export class RestoreVersionRequest {
  @ApiProperty({ description: 'draft.version it replaces; 0 when the plan has no draft' })
  draftVersion!: number;
}

export class EstimateAssumptionsBody {
  @ApiProperty() members!: number;
  @ApiProperty() ordersPerMonth!: number;
  @ApiProperty() averageOrderMinor!: number;
  @ApiProperty() deliveryCostMinor!: number;
  @ApiProperty() commissionBps!: number;
}

export class EstimatePlanRequest {
  @ApiProperty({ type: EstimateAssumptionsBody }) assumptions!: EstimateAssumptionsBody;
}

export class PlanEstimateBody {
  @ApiProperty() commissionMinor!: number;
  @ApiProperty() deliveryMinor!: number;
  @ApiProperty() creditMinor!: number;
  @ApiProperty() couponsMinor!: number;
  @ApiProperty({ description: 'Commission less the costs; may be below zero' })
  resultMinor!: number;
}

export class EstimateBody {
  @ApiProperty({ type: EstimateAssumptionsBody }) assumptions!: EstimateAssumptionsBody;
  @ApiProperty({ description: 'ISO 4217' }) currency!: string;
  @ApiProperty({ type: PlanEstimateBody, nullable: true }) draft!: PlanEstimate | null;
  @ApiProperty({ type: PlanEstimateBody, nullable: true }) live!: PlanEstimate | null;
}

export const estimateBody = (view: EstimateView): EstimateBody => ({ ...view });

export class ChangeProgramStatusRequest {
  @ApiProperty({ enum: ['on', 'off'] }) status!: string;
  @ApiProperty({ description: 'version of the program the admin saw' }) version!: number;
  @ApiProperty({ maxLength: 500 }) reason!: string;
}

export class ProgramStatusBody {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: PROGRAM_STATUSES }) status!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ type: SystemRequestRefBody, nullable: true })
  request!: SystemRequestRefBody | null;
}

export const programStatusBody = ({
  program,
  request,
}: ProgramStatusResult): ProgramStatusBody => ({
  id: program.id,
  status: program.status,
  version: program.version,
  request,
});
