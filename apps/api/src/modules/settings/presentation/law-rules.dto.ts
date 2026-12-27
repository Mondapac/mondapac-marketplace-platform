import { ApiProperty } from '@nestjs/swagger';
import type { LawRuleChangePreview } from '../application/use-cases/preview-law-rule-change.use-case';
import type {
  LawRuleProposalView,
  LawRulesView,
  LawRuleVersionView,
} from '../application/use-cases/view-law-rules.use-case';
import type { LawRuleHoldRef } from '../application/use-cases/decide-law-rule-hold.use-case';
import {
  LAW_RULE_NAMES,
  LAW_RULE_OPTIONS,
  MAX_REASON_LENGTH,
  MIN_REASON_LENGTH,
  RETENTION_RULE_NAMES,
} from '../domain/law-rules';

// Bodies of the law and tax rules routes (ADR-0076). Values are whole numbers or one of a field's
// options, by field name; amounts in minor units of the Market's currency, instants UTC, days in the
// Market's time zone.

type LawRuleValuesBody = Record<string, number | string>;

const RULE = { enum: [...LAW_RULE_NAMES] };
const RETENTION_RULE = { enum: [...RETENTION_RULE_NAMES] };
const VALUES = {
  type: Object,
  additionalProperties: { oneOf: [{ type: 'number' }, { type: 'string' }] },
  example: { requiredMinor: 8250, buyerDetailsMinor: 100000 },
  description: 'Every value of the rule, by field name.',
};
const NULLABLE_VALUES = { ...VALUES, nullable: true };
const NULLABLE_ID = { format: 'uuid', type: String, nullable: true } as const;
const NULLABLE_TIME = { format: 'date-time', type: String, nullable: true } as const;
const NAME = { type: String, nullable: true, description: 'The name of the admin.' } as const;
const REASON = {
  minLength: MIN_REASON_LENGTH,
  maxLength: MAX_REASON_LENGTH,
  description: 'Why; always required.',
};

export class LawRuleFieldBody {
  @ApiProperty() name!: string;
  @ApiProperty({ required: false, description: 'With `max`, of a number.' }) min?: number;
  @ApiProperty({ required: false }) max?: number;
  @ApiProperty({
    ...{ required: false, type: [String], enum: LAW_RULE_OPTIONS },
    description: 'Of a choice, instead of `min` and `max`.',
  })
  options?: readonly string[];
}

export class LawRuleInForceBody {
  @ApiProperty({ ...NULLABLE_VALUES, description: 'Null: no such rule, or unreadable.' })
  values!: LawRuleValuesBody | null;
  @ApiProperty({ description: 'The version in force is damaged.' }) unreadable!: boolean;
  @ApiProperty({ ...NULLABLE_ID, description: "Null: the Market's configuration." })
  versionId!: string | null;
  @ApiProperty(NULLABLE_TIME) since!: string | null;
}

export class LawRuleHoldStateBody {
  @ApiProperty({ description: 'Its clean-up deletes nothing.' }) held!: boolean;
  @ApiProperty({ ...NULLABLE_TIME, description: 'When the hold ends; null: no end is decided.' })
  until!: string | null;
  @ApiProperty({ description: 'The number of its last decision; send it back.' }) seq!: number;
}

export class LawRuleBody {
  @ApiProperty(RULE) rule!: string;
  @ApiProperty({ type: [LawRuleFieldBody] }) fields!: LawRuleFieldBody[];
  @ApiProperty({ type: LawRuleInForceBody }) inForce!: LawRuleInForceBody;
  @ApiProperty({ ...NULLABLE_ID, description: 'What a new change follows; send it back.' })
  lastId!: string | null;
  @ApiProperty({
    ...{ type: LawRuleHoldStateBody, nullable: true },
    description: 'The legal hold of a retention rule; null: a rule nothing is deleted by.',
  })
  hold!: LawRuleHoldStateBody | null;
}

export class LawRuleCancelledBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty(NAME) by!: string | null;
  @ApiProperty() reason!: string;
}

export class LawRuleVersionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(RULE) rule!: string;
  @ApiProperty({ ...NULLABLE_VALUES, description: 'Null: damaged.' })
  values!: LawRuleValuesBody | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ enum: ['scheduled', 'in-force', 'ended', 'cancelled'] }) state!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ format: 'date-time' }) scheduledAt!: string;
  @ApiProperty(NAME) scheduledBy!: string | null;
  @ApiProperty({ type: LawRuleCancelledBody, nullable: true })
  cancelled!: LawRuleCancelledBody | null;
  @ApiProperty({
    description: 'Not started, followed by none, and with the notice its cancellation needs.',
  })
  cancellable!: boolean;
  @ApiProperty({
    description: 'Cancelling it is proposed while a second admin is required.',
  })
  cancelNeedsSecond!: boolean;
}

export class LawRuleHoldBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(RETENTION_RULE) rule!: string;
  @ApiProperty({ description: 'True: a hold. False: its end.' }) held!: boolean;
  @ApiProperty({ format: 'date-time' }) effectiveAt!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ format: 'date-time' }) decidedAt!: string;
  @ApiProperty(NAME) decidedBy!: string | null;
}

export class LawRuleProposalBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(RULE) rule!: string;
  @ApiProperty({ enum: ['schedule', 'cancel', 'release'] }) kind!: string;
  @ApiProperty({
    ...NULLABLE_VALUES,
    description: 'Null: not a change of the values, or one that cannot be read (stale).',
  })
  values!: LawRuleValuesBody | null;
  @ApiProperty({
    ...{ type: String, nullable: true, example: '2027-07-01' },
    description: "The day a change starts in the Market's zone; null: as soon as it is approved.",
  })
  startsOn!: string | null;
  @ApiProperty({ ...NULLABLE_ID, description: 'The change this one follows.' })
  followsId!: string | null;
  @ApiProperty({ ...NULLABLE_ID, description: 'The change this one cancels.' })
  versionId!: string | null;
  @ApiProperty() reason!: string;
  @ApiProperty({ format: 'date-time' }) proposedAt!: string;
  @ApiProperty(NAME) proposedBy!: string | null;
  @ApiProperty({ description: 'It was made on something that changed: withdraw it.' })
  stale!: boolean;
  @ApiProperty({
    ...{ type: String, nullable: true },
    description: 'The refusal this admin would get for approving it; null: none.',
  })
  blockedBy!: string | null;
}

export class LawRulesBody {
  @ApiProperty({ format: 'date-time' }) now!: string;
  @ApiProperty({ description: 'ISO 4217, the currency of every amount.' }) currency!: string;
  @ApiProperty({ description: 'IANA, the zone every start is a midnight of.' }) timeZone!: string;
  @ApiProperty({ type: [LawRuleBody] }) rules!: LawRuleBody[];
  @ApiProperty({ type: [LawRuleVersionBody], description: 'The latest 200, newest first.' })
  versions!: LawRuleVersionBody[];
  @ApiProperty({ type: [LawRuleHoldBody], description: 'The latest 200, newest first.' })
  holds!: LawRuleHoldBody[];
  @ApiProperty({ description: 'Changes are proposed, and another admin approves them.' })
  secondAdminRequired!: boolean;
  @ApiProperty({ type: [LawRuleProposalBody], description: 'What waits, at most one of a rule.' })
  proposals!: LawRuleProposalBody[];
}

export class LawRuleChangeRequest {
  @ApiProperty(RULE) rule!: string;
  @ApiProperty(VALUES) values!: LawRuleValuesBody;
  @ApiProperty({ description: 'True: as soon as it is confirmed. False: on `startsOn`.' })
  startsNow!: boolean;
  @ApiProperty({
    ...{ required: false, type: String, nullable: true, example: '2027-07-01' },
    description: "The day it starts, at midnight in the Market's time zone.",
  })
  startsOn?: string | null;
  @ApiProperty({ ...NULLABLE_ID, description: 'The `lastId` the admin saw.' })
  followsId!: string | null;
}

export class ScheduleLawRuleRequest extends LawRuleChangeRequest {
  @ApiProperty(REASON) reason!: string;
}

export class ProposeLawRuleRequest {
  @ApiProperty({
    enum: ['schedule', 'cancel', 'release'],
    description: 'schedule: the fields of a change. cancel: `versionId`. release: `rule`, `seq`.',
  })
  kind!: string;
  @ApiProperty({ ...RULE, required: false }) rule?: string;
  @ApiProperty({ ...VALUES, required: false }) values?: LawRuleValuesBody;
  @ApiProperty({ required: false }) startsNow?: boolean;
  @ApiProperty({ required: false, type: String, nullable: true, example: '2027-07-01' })
  startsOn?: string | null;
  @ApiProperty({ ...NULLABLE_ID, required: false }) followsId?: string | null;
  @ApiProperty({ required: false, format: 'uuid' }) versionId?: string;
  @ApiProperty({ required: false, description: 'The `hold.seq` the admin saw.' }) seq?: number;
  @ApiProperty(REASON) reason!: string;
}

export class LawRuleProposalRefBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
}

export class CancelLawRuleRequest {
  @ApiProperty(REASON) reason!: string;
}

export class LawRuleHoldRequest {
  @ApiProperty(RETENTION_RULE) rule!: string;
  @ApiProperty({ description: 'True: stop its clean-up at once. False: end that stop in 30 days.' })
  held!: boolean;
  @ApiProperty({ description: 'The `hold.seq` the admin saw.' }) seq!: number;
  @ApiProperty(REASON) reason!: string;
}

export class LawRuleHoldRefBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'date-time' }) effectiveAt!: string;
}

export class LawRuleDeletesBody {
  @ApiProperty({ type: Number, nullable: true, description: 'Null: not known.' })
  count!: number | null;
  @ApiProperty({ description: 'There are more than `count`.' }) more!: boolean;
}

export class LawRulePreviewBody {
  @ApiProperty(RULE) rule!: string;
  @ApiProperty({ ...NULLABLE_VALUES, description: 'What it takes over from.' })
  before!: LawRuleValuesBody | null;
  @ApiProperty(VALUES) after!: LawRuleValuesBody;
  @ApiProperty({ ...NULLABLE_TIME, description: 'Null: at once.' }) startsAt!: string | null;
  @ApiProperty({ description: 'The notice this change needs, in hours; 0: none.' })
  noticeHours!: number;
  @ApiProperty({
    description: 'Hours before its start until which it can be cancelled; 0: a minute.',
  })
  cancelNoticeHours!: number;
  @ApiProperty({ description: 'It would start before `earliestDay` and cannot be scheduled.' })
  tooEarly!: boolean;
  @ApiProperty({ example: '2027-07-01' }) earliestDay!: string;
  @ApiProperty({ description: 'What the two-step code is asked for.' }) subject!: string;
  @ApiProperty({
    ...{ type: LawRuleDeletesBody, nullable: true },
    description:
      'The records there now that it deletes on its first day; null: it deletes nothing that is ' +
      'there now.',
  })
  deletes!: LawRuleDeletesBody | null;
}

export class LawRuleVersionRef {
  @ApiProperty({ format: 'uuid' }) id!: string;
}

const versionBody = (version: LawRuleVersionView): LawRuleVersionBody => ({
  ...version,
  startsAt: version.startsAt.toString(),
  scheduledAt: version.scheduledAt.toString(),
  cancelled:
    version.cancelled === null
      ? null
      : { ...version.cancelled, at: version.cancelled.at.toString() },
});

const proposalBody = ({ change, ...proposal }: LawRuleProposalView): LawRuleProposalBody => ({
  ...proposal,
  kind: change?.kind ?? 'schedule',
  values: change?.kind === 'schedule' ? change.values : null,
  startsOn: change?.kind === 'schedule' ? change.startsOn : null,
  followsId: change?.kind === 'schedule' ? change.followsId : null,
  versionId: change?.kind === 'cancel' ? change.versionId : null,
  proposedAt: proposal.proposedAt.toString(),
});

export const lawRulesBody = (view: LawRulesView): LawRulesBody => ({
  now: view.now.toString(),
  currency: view.currency,
  timeZone: view.timeZone,
  rules: view.rules.map(({ inForce, fields, hold, ...rule }) => ({
    ...rule,
    hold: hold === null ? null : { ...hold, until: hold.until?.toString() ?? null },
    fields: [...fields],
    inForce: { ...inForce, since: inForce.since?.toString() ?? null },
  })),
  versions: view.versions.map(versionBody),
  holds: view.holds.map((hold) => ({
    ...hold,
    effectiveAt: hold.effectiveAt.toString(),
    decidedAt: hold.decidedAt.toString(),
  })),
  secondAdminRequired: view.secondAdminRequired,
  proposals: view.proposals.map(proposalBody),
});

export const lawRuleHoldRefBody = ({ id, effectiveAt }: LawRuleHoldRef): LawRuleHoldRefBody => ({
  id,
  effectiveAt: effectiveAt.toString(),
});

export const lawRulePreviewBody = (preview: LawRuleChangePreview): LawRulePreviewBody => ({
  rule: preview.rule,
  before: preview.before,
  after: preview.after,
  startsAt: preview.startsAt?.toString() ?? null,
  noticeHours: preview.noticeHours,
  cancelNoticeHours: preview.cancelNoticeHours,
  tooEarly: preview.tooEarly,
  earliestDay: preview.earliestDay,
  subject: preview.subject,
  deletes: preview.deletes === null ? null : { ...preview.deletes },
});
