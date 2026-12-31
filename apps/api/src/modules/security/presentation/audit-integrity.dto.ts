import { ApiProperty } from '@nestjs/swagger';
import type { AuditCheckRunView } from '../../../platform/audit/audit-checks';
import type { AuditIntegrityView } from '../application/use-cases/view-audit-integrity.use-case';
import { AUDIT_INTEGRITY_STATES } from '../domain/audit-integrity';

export class AuditCheckRunBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['full', 'incremental'] }) kind!: string;
  @ApiProperty({ enum: ['schedule', 'request'] }) trigger!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) requestedBy!: string | null;
  @ApiProperty({ format: 'date-time' }) startedAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) finishedAt!: string | null;
  @ApiProperty({
    enum: ['running', 'complete', 'incomplete', 'failed', 'abandoned'],
    description: 'abandoned: the process that ran it ended before it did.',
  })
  state!: string;
  @ApiProperty({ nullable: true, type: Number }) sealsChecked!: number | null;
  @ApiProperty({ nullable: true, type: Number }) findings!: number | null;
  @ApiProperty({
    enum: ['not-set-up', 'read', 'recent', 'unreadable'],
    nullable: true,
    type: String,
    description: 'The copy outside the database.',
  })
  anchors!: string | null;
}

export class AuditCheckRequestBody {
  @ApiProperty({ format: 'uuid' }) requestedBy!: string;
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
}

export class AuditOpenFindingsBody {
  @ApiProperty({ description: 'The audit log may have been changed.' }) s1!: number;
  @ApiProperty({ description: 'Sealing or checking needs a person.' }) s2!: number;
  @ApiProperty({ description: 'A record to look at.' }) s3!: number;
}

export class AuditIntegrityBody {
  @ApiProperty({
    enum: AUDIT_INTEGRITY_STATES,
    description:
      'What the last checks say, worst first. nothing-found: the last check found nothing, no more ' +
      'than that. Show it with the age of the check.',
  })
  state!: string;
  @ApiProperty({ nullable: true, type: AuditCheckRunBody }) last!: AuditCheckRunBody | null;
  @ApiProperty({ nullable: true, type: AuditCheckRunBody }) lastComplete!: AuditCheckRunBody | null;
  @ApiProperty({ nullable: true, type: AuditCheckRunBody })
  lastCompleteFull!: AuditCheckRunBody | null;
  @ApiProperty({ nullable: true, type: AuditCheckRequestBody })
  openRequest!: AuditCheckRequestBody | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When a check may be asked for again; null when it may be now.',
  })
  nextRequestAt!: string | null;
  @ApiProperty({ type: AuditOpenFindingsBody }) openFindings!: AuditOpenFindingsBody;
}

export class AuditCheckRequestedBody {
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
}

const runBody = (run: AuditCheckRunView | null): AuditCheckRunBody | null =>
  run === null
    ? null
    : {
        ...run,
        startedAt: run.startedAt.toString(),
        finishedAt: run.finishedAt?.toString() ?? null,
      };

export function auditIntegrityBody(view: AuditIntegrityView): AuditIntegrityBody {
  const { openRequest } = view;
  return {
    state: view.state,
    last: runBody(view.last),
    lastComplete: runBody(view.lastComplete),
    lastCompleteFull: runBody(view.lastCompleteFull),
    openRequest:
      openRequest === null
        ? null
        : {
            requestedBy: openRequest.requestedBy,
            requestedAt: openRequest.requestedAt.toString(),
          },
    nextRequestAt: view.nextRequestAt?.toString() ?? null,
    openFindings: { ...view.openFindings },
  };
}
