import { ApiProperty } from '@nestjs/swagger';
import {
  REFERRAL_LIST_VIEWS,
  type ReferralListPage,
  type ReferralListRow,
} from '../application/use-cases/list-referrals.use-case';
import type { ReferralListCounts } from '../application/use-cases/count-referrals.use-case';
import {
  REFERRAL_FINDINGS,
  REFERRAL_HOLD_REASONS,
  REFERRAL_REFUSAL_REASONS,
  REFERRAL_REJECT_REASONS,
  REFERRAL_REOPEN_REASONS,
  REFERRAL_STATUSES,
} from '../domain/credit';
import { ReferralRewardBody, referralRewardBody } from './admin-referral-program.dto';

// Bodies of the admin list of buyer referrals. Amounts are digit strings of minor units (ADR-0007).

export class ReferralPeopleBody {
  @ApiProperty({ format: 'uuid', description: 'The buyer who invited.' })
  referrerAccountId!: string;
  @ApiProperty({ format: 'uuid', description: 'The friend.' }) refereeAccountId!: string;
}

export class ReferralLastCheckBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({
    enum: REFERRAL_FINDINGS,
    isArray: true,
    description: 'Empty: nothing speaks against it.',
  })
  findings!: string[];
}

export class ReferralRowTermsBody {
  @ApiProperty() version!: number;
  @ApiProperty() testMode!: boolean;
  @ApiProperty({ description: 'Minor units, digits only.' }) minFirstOrderMinor!: string;
  @ApiProperty({ type: ReferralRewardBody }) referrer!: ReferralRewardBody;
  @ApiProperty({ type: ReferralRewardBody }) referee!: ReferralRewardBody;
}

export class ReferralReopenedBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ enum: REFERRAL_REJECT_REASONS, description: 'What it was refused for.' })
  from!: string;
  @ApiProperty({ enum: REFERRAL_REOPEN_REASONS }) reason!: string;
  @ApiProperty() ticketRef!: string;
}

export class ReferralRowBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    enum: REFERRAL_STATUSES,
    description:
      'PENDING: waits for the first order. HELD: a person decides. QUALIFIED: rewarded. ' +
      'REJECTED: refused. EXPIRED: no order in time.',
  })
  status!: string;
  @ApiProperty({ format: 'date-time' }) joinedAt!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
  @ApiProperty({
    nullable: true,
    type: ReferralPeopleBody,
    description: 'Null for a caller without customers.customers.view.',
  })
  people!: ReferralPeopleBody | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) orderId!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) heldAt!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'When a WAITING referral (its order can still be returned) is looked at again.',
  })
  dueAt!: string | null;
  @ApiProperty({ enum: REFERRAL_HOLD_REASONS, isArray: true }) holdReasons!: string[];
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description:
      'An admin released it and it is being checked; it can be asked again after 1 hour.',
  })
  releaseRequestedAt!: string | null;
  @ApiProperty({ nullable: true, type: ReferralLastCheckBody })
  lastCheck!: ReferralLastCheckBody | null;
  @ApiProperty({ nullable: true, enum: REFERRAL_REJECT_REASONS }) rejectReason!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) decidedAt!: string | null;
  @ApiProperty({ description: 'An admin decided it, not the system.' }) decidedByPerson!: boolean;
  @ApiProperty({
    nullable: true,
    type: ReferralReopenedBody,
    description: 'An admin opened it again after it was refused; possible once.',
  })
  reopened!: ReferralReopenedBody | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'What its rewards can cost at most, minor units.',
  })
  costMinor!: string | null;
  @ApiProperty({
    nullable: true,
    type: ReferralRowTermsBody,
    description: 'The version it was made under.',
  })
  terms!: ReferralRowTermsBody | null;
}

export class ReferralPageBody {
  @ApiProperty({ enum: REFERRAL_LIST_VIEWS }) view!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ type: [ReferralRowBody] }) items!: ReferralRowBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with paging=prev-next.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export class ReferralCountsBody {
  @ApiProperty({ type: Object, description: 'The count of each tab.' })
  counts!: Readonly<Record<string, number>>;
}

export class RefuseReferralRequest {
  @ApiProperty({ enum: REFERRAL_REFUSAL_REASONS }) reason!: string;
}

export class ReopenReferralRequest {
  @ApiProperty({ enum: REFERRAL_REOPEN_REASONS }) reason!: string;
  @ApiProperty({
    maxLength: 64,
    description: 'The support ticket in which the buyer asked. Not a name or an email.',
  })
  ticketRef!: string;
}

export class ReleaseReferralRequest {
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'The `lastCheck.at` the admin saw; null: there was none.',
  })
  seenCheckAt!: string | null;
}

export class ReferralAskedBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
}

const rowBody = (row: ReferralListRow): ReferralRowBody => ({
  id: row.id,
  status: row.status,
  joinedAt: row.joinedAt.toString(),
  expiresAt: row.expiresAt.toString(),
  people: row.people,
  orderId: row.orderId,
  heldAt: row.heldAt?.toString() ?? null,
  dueAt: row.dueAt?.toString() ?? null,
  holdReasons: [...row.holdReasons],
  releaseRequestedAt: row.releaseRequestedAt?.toString() ?? null,
  lastCheck:
    row.lastCheck === null
      ? null
      : { at: row.lastCheck.at.toString(), findings: [...row.lastCheck.findings] },
  rejectReason: row.rejectReason,
  decidedAt: row.decidedAt?.toString() ?? null,
  decidedByPerson: row.decidedByPerson,
  reopened:
    row.reopened === null
      ? null
      : {
          at: row.reopened.at.toString(),
          from: row.reopened.from,
          reason: row.reopened.reason,
          ticketRef: row.reopened.ticketRef,
        },
  costMinor: row.costMinor === null ? null : String(row.costMinor),
  terms:
    row.terms === null
      ? null
      : {
          version: row.terms.version,
          testMode: row.terms.testMode,
          minFirstOrderMinor: String(row.terms.minFirstOrderMinor),
          referrer: referralRewardBody(row.terms.referrer),
          referee: referralRewardBody(row.terms.referee),
        },
});

export const referralPageBody = (page: ReferralListPage): ReferralPageBody => ({
  view: page.view,
  currency: page.currency,
  items: page.items.map(rowBody),
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
});

export const referralCountsBody = (counts: ReferralListCounts): ReferralCountsBody => ({ counts });
