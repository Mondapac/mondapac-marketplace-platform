import { ApiProperty } from '@nestjs/swagger';
import type { TaxRegistrationView } from '../application/use-cases/tax-registration-read.use-case';
import { BUYING_CLOSED_REASONS } from '../domain/buying-gate';
import { REGISTER_OUTCOMES } from '../domain/register-check';
import { TAX_RECORDERS } from '../domain/tax-registration';
import { TAX_CHANGE_KINDS, TAX_EVIDENCE_TYPES } from '../domain/tax-registration-change';
import { TAX_REPORT_REFUSALS } from '../domain/tax-report';
import {
  TAX_CHECK_RESULTS,
  TAX_SETTLERS,
  TAX_STANDING_STATES,
} from '../domain/tax-registration-standing';

const INSTANT = { type: String, format: 'date-time' } as const;
const DATE = { type: String, format: 'date' } as const;

export class TaxPeriodBody {
  @ApiProperty() id!: string;
  @ApiProperty() registered!: boolean;
  @ApiProperty({ ...DATE, description: 'The local date it starts on, in `zone`.' }) from!: string;
  @ApiProperty({ description: 'IANA zone.' }) zone!: string;
  @ApiProperty(INSTANT) validFrom!: string;
  @ApiProperty({ ...INSTANT, nullable: true }) validTo!: string | null;
  @ApiProperty({ enum: TAX_RECORDERS }) recordedBy!: string;
  @ApiProperty(INSTANT) recordedAt!: string;
  @ApiProperty({ ...INSTANT, nullable: true, description: 'Set on a corrected period.' })
  replacedAt!: string | null;
}

export class TaxLastCheckBody {
  @ApiProperty({ enum: TAX_CHECK_RESULTS }) result!: string;
  @ApiProperty(INSTANT) at!: string;
}

export class TaxAnswerBody {
  @ApiProperty() periodId!: string;
  @ApiProperty() registered!: boolean;
  @ApiProperty({ ...DATE, nullable: true }) from!: string | null;
  @ApiProperty({ enum: TAX_STANDING_STATES }) state!: string;
  @ApiProperty({ enum: TAX_SETTLERS, nullable: true, type: String }) settledBy!: string | null;
  @ApiProperty({ ...INSTANT, nullable: true }) settledAt!: string | null;
  @ApiProperty({ ...INSTANT, nullable: true }) differsSince!: string | null;
  @ApiProperty({ ...INSTANT, nullable: true }) deadline!: string | null;
  @ApiProperty({ type: TaxLastCheckBody, nullable: true }) lastCheck!: TaxLastCheckBody | null;
  @ApiProperty({ description: 'An application under review whose approval waits for this.' })
  holdsApproval!: boolean;
}

export class TaxCheckBody {
  @ApiProperty({ enum: REGISTER_OUTCOMES }) outcome!: string;
  @ApiProperty({ type: Boolean, nullable: true, description: 'Null: the register did not say.' })
  registered!: boolean | null;
  @ApiProperty({ ...DATE, nullable: true }) registeredFrom!: string | null;
  @ApiProperty(INSTANT) at!: string;
}

export class TaxEvidenceBody {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: TAX_EVIDENCE_TYPES }) mediaType!: string;
  @ApiProperty() byteSize!: number;
}

export class TaxChangeEvidenceBody extends TaxEvidenceBody {
  @ApiProperty({ description: 'Its retention period ended: the content is gone.' })
  removed!: boolean;
}

export class TaxChangeBody {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: TAX_CHANGE_KINDS }) kind!: string;
  @ApiProperty() periodId!: string;
  @ApiProperty({ type: String, nullable: true }) replacedPeriodId!: string | null;
  @ApiProperty() registered!: boolean;
  @ApiProperty() ordersAffected!: number;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: String, nullable: true, description: "The admin's name." })
  changedBy!: string | null;
  @ApiProperty(INSTANT) at!: string;
  @ApiProperty({ type: [TaxChangeEvidenceBody] }) evidence!: readonly TaxChangeEvidenceBody[];
}

export class TaxBuyingBody {
  @ApiProperty({
    description: 'False: this Market does not close sellers yet, and `reason` is what would.',
  })
  enforced!: boolean;
  @ApiProperty({ enum: BUYING_CLOSED_REASONS, nullable: true, type: String })
  reason!: string | null;
  @ApiProperty({ description: 'A difference closes the seller at its deadline.' })
  differenceCloses!: boolean;
}

export class TaxOpenReportBody {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'To send back when it is turned down.' }) version!: number;
  @ApiProperty() registered!: boolean;
  @ApiProperty({ ...DATE, nullable: true, description: 'Null: the answer in force is right.' })
  effectiveFrom!: string | null;
  @ApiProperty(INSTANT) createdAt!: string;
  @ApiProperty({
    enum: ['open', 'matched'],
    description:
      '`matched`: the register agreed and the period runs from then; `effectiveFrom` is an earlier ' +
      'day that nobody has decided about.',
  })
  status!: string;
}

export class TaxReportTurnDownRequest {
  @ApiProperty() reportId!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ enum: TAX_REPORT_REFUSALS, description: 'The seller reads it in its panel.' })
  refusal!: string;
}

export class TaxRegistrationBody {
  @ApiProperty() sellerId!: string;
  @ApiProperty({ enum: ['approved', 'application', 'none'] }) stage!: string;
  @ApiProperty({ type: String, nullable: true }) zone!: string | null;
  @ApiProperty({ type: TaxAnswerBody, nullable: true }) answer!: TaxAnswerBody | null;
  @ApiProperty({
    type: TaxOpenReportBody,
    nullable: true,
    description: 'What the seller reported and nobody has settled. It has no effect by itself.',
  })
  report!: TaxOpenReportBody | null;
  @ApiProperty({ type: TaxBuyingBody, nullable: true, description: 'Approved sellers only.' })
  buying!: TaxBuyingBody | null;
  @ApiProperty({ type: [TaxPeriodBody] }) periods!: readonly TaxPeriodBody[];
  @ApiProperty({ enum: ['configured', 'none'] }) lookup!: string;
  @ApiProperty({ type: [TaxCheckBody] }) checks!: readonly TaxCheckBody[];
  @ApiProperty({ type: [TaxChangeBody] }) changes!: readonly TaxChangeBody[];
}

const text = (value: { toString(): string } | null): string | null => value?.toString() ?? null;

export function taxRegistrationBody(view: TaxRegistrationView): TaxRegistrationBody {
  const { answer } = view;
  return {
    sellerId: view.sellerId,
    stage: view.stage,
    zone: view.zone,
    answer:
      answer === null
        ? null
        : {
            periodId: answer.periodId,
            registered: answer.registered,
            from: text(answer.from),
            state: answer.state,
            settledBy: answer.settledBy,
            settledAt: text(answer.settledAt),
            differsSince: text(answer.differsSince),
            deadline: text(answer.deadline),
            lastCheck:
              answer.lastCheck === null
                ? null
                : { result: answer.lastCheck.result, at: answer.lastCheck.at.toString() },
            holdsApproval: answer.holdsApproval,
          },
    report:
      view.report === null
        ? null
        : {
            id: view.report.id,
            version: view.report.version,
            registered: view.report.registered,
            effectiveFrom: text(view.report.effectiveFromLocal),
            createdAt: view.report.createdAt.toString(),
            status: view.report.status,
          },
    buying: view.buying,
    periods: view.periods.map((period) => ({
      id: period.id,
      registered: period.registered,
      from: period.from.toString(),
      zone: period.zone,
      validFrom: period.validFrom.toString(),
      validTo: text(period.validTo),
      recordedBy: period.recordedBy,
      recordedAt: period.recordedAt.toString(),
      replacedAt: text(period.replacedAt),
    })),
    lookup: view.lookup,
    checks: view.checks.map((check) => ({
      outcome: check.outcome,
      registered: check.registered,
      registeredFrom: text(check.registeredFrom),
      at: check.at.toString(),
    })),
    changes: view.changes.map((change) => ({ ...change, at: change.at.toString() })),
  };
}

export class TaxEvidenceUploadRequest {
  @ApiProperty({ format: 'byte', description: 'A PDF or a picture of at most 5 MiB, in base64.' })
  file!: string;
}

export class TaxRegistrationDraftRequest {
  @ApiProperty({
    enum: TAX_CHANGE_KINDS,
    description:
      'first: the seller has no period; change: another answer from a date; correct: a period was ' +
      'wrong; confirm: the answer stands as it is.',
  })
  kind!: string;

  @ApiProperty({ required: false, description: 'The period; for correct and confirm only.' })
  targetPeriodId?: string;

  @ApiProperty({ description: 'The answer; for confirm the one that stands.' })
  registered!: boolean;

  @ApiProperty({
    ...DATE,
    required: false,
    description:
      "The first day of the answer in the seller's zone, not in the future. Left out: from now, " +
      'and for correct the start stays. Never for confirm.',
  })
  effectiveFrom?: string;

  @ApiProperty({ minLength: 10, maxLength: 500, description: 'Kept encrypted; never logged.' })
  reason!: string;

  @ApiProperty({ type: [String], minItems: 1, maxItems: 5, description: "This admin's uploads." })
  evidenceIds!: readonly string[];

  @ApiProperty({
    type: String,
    format: 'uuid',
    required: false,
    nullable: true,
    description:
      "The seller's open report the page showed; null or left out when it showed none. Another one " +
      'open now is `conflict.stale`.',
  })
  reportId?: string | null;
}

export class TaxRegistrationDraftBody {
  @ApiProperty() draftId!: string;
  @ApiProperty({
    description: 'What to ask the two-step code for, with sellers.tax-registration.change.',
  })
  subject!: string;
  @ApiProperty(INSTANT) expiresAt!: string;
  @ApiProperty({
    description: 'Paid orders placed in the time whose answer changes. They stay as they are.',
  })
  ordersAffected!: number;
  @ApiProperty({
    description: 'The register is known to say otherwise than the answer that will be in force.',
  })
  registerDiffers!: boolean;
}

export class TaxRegistrationApplyRequest {
  @ApiProperty() draftId!: string;
}

export class TaxRegistrationAppliedBody {
  @ApiProperty() changeId!: string;
  @ApiProperty() periodId!: string;
  @ApiProperty() ordersAffected!: number;
}

export class TaxReadinessClosedWhenBody {
  @ApiProperty({ description: 'While an overdue difference only warns.' }) warn!: number;
  @ApiProperty({ description: 'While an overdue difference closes.' }) close!: number;
}

export class TaxReadinessBody {
  @ApiProperty({ description: 'The approved sellers of the Market.' }) approved!: number;
  @ApiProperty({ description: 'Of them, those the register says something else about.' })
  differs!: number;
  @ApiProperty({
    description: 'Of them, those neither the register nor an admin has settled, and no answer yet.',
  })
  notChecked!: number;
  @ApiProperty({
    description: 'Of them, those closed for buying, or that would be while `enforced` is false.',
  })
  closed!: number;
  @ApiProperty({
    description: 'The same count for each answer to what an overdue difference does.',
  })
  closedWhen!: TaxReadinessClosedWhenBody;
  @ApiProperty({ description: 'Whether this Market closes sellers without a settled answer.' })
  enforced!: boolean;
}
