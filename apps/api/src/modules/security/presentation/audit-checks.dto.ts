import { ApiProperty } from '@nestjs/swagger';
import type { ListPage } from '../../../platform/list-query';
import type {
  AuditCheckDetail,
  AuditCheckItem,
} from '../application/use-cases/view-audit-check.use-case';
import {
  AUDIT_CHECK_COPIES,
  AUDIT_CHECK_EXPORT_COLUMNS,
  AUDIT_CHECK_KINDS,
  AUDIT_CHECK_RESULTS,
  AUDIT_CHECK_SORTS,
  AUDIT_CHECK_STARTED_BY,
  AUDIT_CHECK_VIEWS,
  AUDIT_FINDING_SEVERITIES,
} from '../domain/audit-check-list';
import { AUDIT_FINDING_TYPES } from '../../../platform/audit/audit-finding-policy';
import { AuditCheckRunBody } from './audit-integrity.dto';

const TIME = { format: 'date-time' } as const;
const NULLABLE_TEXT = { nullable: true, type: String } as const;

export class AuditCheckItemBody extends AuditCheckRunBody {
  @ApiProperty({
    enum: AUDIT_CHECK_RESULTS,
    description:
      'nothing-found: it finished and found nothing, no more than that. problem-found wins over ' +
      'not-finished. A check that says running for over 15 minutes is not-finished.',
  })
  result!: string;
  @ApiProperty({ ...NULLABLE_TEXT, description: 'Null: a scheduled check, or no name known.' })
  requestedByName!: string | null;
}

export class AuditCheckPageBody {
  @ApiProperty({ type: [AuditCheckItemBody] }) items!: AuditCheckItemBody[];
  @ApiProperty({ nullable: true, type: Number }) total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export class AuditCheckFindingBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: [...AUDIT_FINDING_TYPES, 'unknown'] }) type!: string;
  @ApiProperty({
    enum: AUDIT_FINDING_SEVERITIES,
    description:
      's1: the log may have been changed. s2: sealing or checking needs a person. s3: a look.',
  })
  severity!: string;
  @ApiProperty({ ...NULLABLE_TEXT, description: 'The number of the record in the chain.' })
  chainSeq!: string | null;
  @ApiProperty({ ...NULLABLE_TEXT, format: 'uuid', description: 'The record in the audit log.' })
  auditLogId!: string | null;
  @ApiProperty({ description: 'Still open now.' }) open!: boolean;
  @ApiProperty({ description: 'This check was the first that saw it.' }) foundHere!: boolean;
  @ApiProperty(TIME) firstSeenAt!: string;
  @ApiProperty(TIME) lastSeenAt!: string;
  @ApiProperty({
    ...NULLABLE_TEXT,
    format: 'uuid',
    description: 'Its alert in the security centre.',
  })
  alertId!: string | null;
}

export class AuditCheckDetailBody extends AuditCheckItemBody {
  @ApiProperty({ ...NULLABLE_TEXT, description: 'The first record number it checked.' })
  fromSeq!: string | null;
  @ApiProperty({ ...NULLABLE_TEXT, description: 'The last record number it checked against.' })
  pinnedHead!: string | null;
  @ApiProperty({
    type: [AuditCheckFindingBody],
    description: 'The findings open while it ran, the worst first; at most 100.',
  })
  found!: AuditCheckFindingBody[];
  @ApiProperty({ description: 'How many there are in all.' }) foundTotal!: number;
}

export class ExportAuditChecksRequest {
  @ApiProperty({ required: false, enum: ['csv', 'xlsx'], description: 'Default csv.' })
  format?: string;
  @ApiProperty({
    required: false,
    description: `Comma-separated, in the order shown: ${AUDIT_CHECK_EXPORT_COLUMNS.join(', ')}.`,
  })
  columns?: string;
  @ApiProperty({
    required: false,
    type: [String],
    description:
      'Chosen checks, at most 200; no filter beside them. Without it, the filters below.',
  })
  ids?: string[];
  @ApiProperty({ required: false, enum: AUDIT_CHECK_SORTS }) sort?: string;
  @ApiProperty({ required: false, enum: ['asc', 'desc'] }) direction?: string;
  @ApiProperty({ required: false, enum: AUDIT_CHECK_VIEWS }) view?: string;
  @ApiProperty({ required: false, description: 'As in the list.' }) q?: string;
  @ApiProperty({ required: false, format: 'date-time' }) from?: string;
  @ApiProperty({ required: false, format: 'date-time' }) to?: string;
  @ApiProperty({ required: false, enum: AUDIT_CHECK_KINDS }) kind?: string;
  @ApiProperty({ required: false, enum: AUDIT_CHECK_RESULTS }) result?: string;
  @ApiProperty({ required: false, enum: AUDIT_CHECK_COPIES }) copy?: string;
  @ApiProperty({ required: false, enum: AUDIT_FINDING_TYPES }) finding?: string;
  @ApiProperty({ required: false, enum: AUDIT_FINDING_SEVERITIES }) severity?: string;
  @ApiProperty({ required: false, enum: AUDIT_CHECK_STARTED_BY }) startedBy?: string;
}

const itemBody = (item: AuditCheckItem): AuditCheckItemBody => ({
  id: item.id,
  kind: item.kind,
  trigger: item.trigger,
  requestedBy: item.requestedBy,
  requestedByName: item.requestedByName,
  startedAt: item.startedAt.toString(),
  finishedAt: item.finishedAt?.toString() ?? null,
  state: item.state,
  result: item.result,
  sealsChecked: item.sealsChecked,
  findings: item.findings,
  anchors: item.anchors,
});

export const auditCheckPageBody = (page: ListPage<AuditCheckItem>): AuditCheckPageBody => ({
  ...page,
  items: page.items.map(itemBody),
});

export const auditCheckDetailBody = (detail: AuditCheckDetail): AuditCheckDetailBody => ({
  ...itemBody(detail),
  fromSeq: detail.fromSeq?.toString() ?? null,
  pinnedHead: detail.pinnedHead?.toString() ?? null,
  found: detail.found.map((finding) => ({
    id: finding.id,
    type: finding.type,
    severity: finding.severity,
    chainSeq: finding.chainSeq?.toString() ?? null,
    auditLogId: finding.auditLogId,
    open: finding.open,
    foundHere: finding.foundHere,
    firstSeenAt: finding.firstSeenAt.toString(),
    lastSeenAt: finding.lastSeenAt.toString(),
    alertId: finding.alertId,
  })),
  foundTotal: detail.foundTotal,
});
