import { ApiProperty } from '@nestjs/swagger';
import type { AuditLogChoices } from '../application/use-cases/list-audit-log-choices.use-case';
import {
  AUDIT_LOG_VIEWS,
  type AuditLogListPage,
} from '../application/use-cases/list-audit-log.use-case';
import type { AuditLogEntryView } from '../application/use-cases/view-audit-log-entry.use-case';

const ACTORS = ['staff', 'account', 'anonymous', 'system'] as const;

export class AuditActorBody {
  @ApiProperty({
    enum: ACTORS,
    description:
      'staff: a member of the Mondapac team, named. account: an account that is not named here (a ' +
      'buyer, a person of a seller’s team, or one that could not be named). anonymous: not signed ' +
      'in. system: a job or the platform.',
  })
  kind!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) id!: string | null;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
}

export class AuditTargetBody {
  @ApiProperty() type!: string;
  @ApiProperty({ description: 'The id in full; the panel shows a short form.' }) id!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'A shop, an order number or a team member; null when there is none to show.',
  })
  name!: string | null;
}

export class AuditLogRowBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'date-time' }) occurredAt!: string;
  @ApiProperty({ type: AuditActorBody }) actor!: AuditActorBody;
  @ApiProperty({ description: 'The admin acted as another account.' }) actingAs!: boolean;
  @ApiProperty() action!: string;
  @ApiProperty({ description: 'The action in English.' }) label!: string;
  @ApiProperty() module!: string;
  @ApiProperty({ nullable: true, type: String }) area!: string | null;
  @ApiProperty({ description: 'change, view, export or refusal.' }) kind!: string;
  @ApiProperty({ type: AuditTargetBody }) target!: AuditTargetBody;
  @ApiProperty({ description: 'The request, job run or event; a filter of the list.' })
  request!: string;
}

export class AuditLogListRowBody extends AuditLogRowBody {
  @ApiProperty({ type: [String], description: 'Names of the changed fields; never a value.' })
  fields!: string[];
}

export class AuditLogPageBody {
  @ApiProperty({ type: [AuditLogListRowBody] }) items!: AuditLogListRowBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'At most 10,000.' })
  total!: number | null;
  @ApiProperty({ description: 'More rows match than total says.' }) totalCapped!: boolean;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({ nullable: true, type: String, description: 'The `after` of the next page.' })
  next!: string | null;
}

export class AuditFieldSideBody {
  @ApiProperty({
    enum: ['absent', 'hidden', 'withheld', 'value'],
    description:
      'absent: the row records no such field. hidden: recorded, never shown. withheld: an amount, ' +
      'rate, points or postcode that needs the owning module’s key. value: `value`, maybe null.',
  })
  state!: string;
  @ApiProperty({ required: false, nullable: true, type: Object }) value?: unknown;
}

export class AuditFieldBody {
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String, description: 'The declared kind: optional(money).' })
  kind!: string | null;
  @ApiProperty() changed!: boolean;
  @ApiProperty({ type: AuditFieldSideBody }) before!: AuditFieldSideBody;
  @ApiProperty({ type: AuditFieldSideBody }) after!: AuditFieldSideBody;
}

export class AuditSealBody {
  @ApiProperty() epoch!: number;
  @ApiProperty({ description: 'The number of the record in the sealed chain.' }) number!: number;
  @ApiProperty({ format: 'date-time' }) sealedAt!: string;
}

export class AuditLogEntryBody extends AuditLogRowBody {
  @ApiProperty({ type: [AuditFieldBody] }) fields!: AuditFieldBody[];
  @ApiProperty({ description: 'The row records a two-step code for this act.' }) twoStep!: boolean;
  @ApiProperty({ type: AuditSealBody, nullable: true, description: 'Null: waiting to be sealed.' })
  seal!: AuditSealBody | null;
  @ApiProperty({ description: 'Rows of the same request, this one included, up to 10,001.' })
  sameRequest!: number;
  @ApiProperty({
    description:
      'The Market’s currency (ISO 4217), for a field that is a bare number of minor units.',
  })
  currency!: string;
}

export class ExportAuditLogRequest {
  @ApiProperty({ required: false, enum: ['csv', 'xlsx'], description: 'Default csv.' })
  format?: string;
  @ApiProperty({
    required: false,
    description: 'Comma-separated, in the order shown: changed, area, module, request.',
  })
  columns?: string;
  @ApiProperty({
    required: false,
    type: [String],
    description:
      'Chosen records, at most 200; no filter beside them. Without it, the filters below.',
  })
  ids?: string[];
  @ApiProperty({ required: false, enum: ['asc', 'desc'], description: 'By time. Default desc.' })
  direction?: string;
  @ApiProperty({ required: false, enum: AUDIT_LOG_VIEWS }) view?: string;
  @ApiProperty({ required: false, description: 'As in the list.' }) q?: string;
  @ApiProperty({ required: false, format: 'date-time' }) from?: string;
  @ApiProperty({ required: false, format: 'date-time' }) to?: string;
  @ApiProperty({ required: false, format: 'uuid' }) actor?: string;
  @ApiProperty({ required: false }) actorType?: string;
  @ApiProperty({ required: false }) module?: string;
  @ApiProperty({ required: false }) area?: string;
  @ApiProperty({ required: false }) action?: string;
  @ApiProperty({ required: false, format: 'uuid' }) seller?: string;
  @ApiProperty({ required: false }) targetType?: string;
  @ApiProperty({ required: false }) target?: string;
  @ApiProperty({ required: false }) request?: string;
}

export class AuditLogActionChoiceBody {
  @ApiProperty() action!: string;
  @ApiProperty({ description: 'The action in English.' }) label!: string;
  @ApiProperty() module!: string;
  @ApiProperty({ nullable: true, type: String }) area!: string | null;
  @ApiProperty({ description: 'change, view, export or refusal.' }) kind!: string;
}

export class AuditLogChoicesBody {
  @ApiProperty({ type: [String] }) modules!: string[];
  @ApiProperty({ type: [String] }) areas!: string[];
  @ApiProperty({ type: [AuditLogActionChoiceBody] }) actions!: AuditLogActionChoiceBody[];
  @ApiProperty({ type: [String] }) targetTypes!: string[];
}

export function auditLogChoicesBody(choices: AuditLogChoices): AuditLogChoicesBody {
  return {
    modules: [...choices.modules],
    areas: [...choices.areas],
    actions: choices.actions.map((action) => ({ ...action })),
    targetTypes: [...choices.targetTypes],
  };
}

function rowBody(item: Omit<AuditLogListPage['items'][number], 'fields'>): AuditLogRowBody {
  return {
    id: item.id,
    occurredAt: item.occurredAt.toString(),
    actor: { ...item.actor },
    actingAs: item.actingAs,
    action: item.action,
    label: item.label,
    module: item.module,
    area: item.area,
    kind: item.kind,
    target: { ...item.target },
    request: item.correlationId,
  };
}

export function auditLogPageBody(page: AuditLogListPage): AuditLogPageBody {
  return {
    items: page.items.map((item) => ({ ...rowBody(item), fields: [...item.fields] })),
    total: page.total,
    totalCapped: page.totalCapped,
    page: page.page,
    pageSize: page.pageSize,
    paging: page.paging,
    hasNext: page.hasNext,
    next: page.next,
  };
}

export function auditLogEntryBody(view: AuditLogEntryView): AuditLogEntryBody {
  return {
    ...rowBody(view),
    fields: view.fields.map((field) => ({
      ...field,
      before: { ...field.before },
      after: { ...field.after },
    })),
    twoStep: view.twoStep,
    seal:
      view.seal === null
        ? null
        : {
            epoch: view.seal.epoch,
            number: view.seal.chainSeq,
            sealedAt: view.seal.sealedAt.toString(),
          },
    sameRequest: view.sameRequest,
    currency: view.currency,
  };
}
