import { ApiProperty } from '@nestjs/swagger';
import type { CorrectionOutcome } from '../application/use-cases/correct-points.use-case';
import type { MemberListPage } from '../application/use-cases/list-points-members.use-case';
import type { LiabilityAlert } from '../application/use-cases/set-liability-alert.use-case';
import type { LiabilityReport } from '../application/use-cases/view-points-liability.use-case';
import type { MemberView } from '../application/use-cases/view-points-member.use-case';
import { CORRECTION_NOTE_MAX, CORRECTION_REASONS } from '../domain/corrections';
import { INVITE_SIDES } from '../domain/ledger';
import { POINTS_MEMBER_VIEWS } from '../domain/member-points';

// The HTTP shapes of the members of the points program and of the report. Points and money are strings.
// Names and addresses are personal data: every answer is `no-store`, and nothing here is logged.

const POINTS = { description: 'Whole points, as a string' } as const;
const MINOR = {
  type: String,
  nullable: true,
  description: 'Minor units, as a string; null: no reward gives money, so points have no price',
} as const;
const DATE = { type: String, nullable: true, format: 'date-time' } as const;
const ENTRY_KINDS = ['PENDING', 'FINAL', 'REVERSAL', 'SPEND', 'EXPIRY', 'CORRECTION'];

class LastChangeBody {
  @ApiProperty({ enum: ENTRY_KINDS }) kind!: string;
  @ApiProperty({ format: 'date-time' }) at!: string;
}
class PointsMemberBody {
  @ApiProperty() accountId!: string;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ description: 'Usable points; below zero after a refund of points that were used' })
  available!: string;
  @ApiProperty(POINTS) pending!: string;
  @ApiProperty({ ...DATE, description: 'When the points account was opened; null: none yet' })
  joinedAt!: string | null;
  @ApiProperty({ ...DATE, description: 'The customer deleted the account' })
  closedAt!: string | null;
  @ApiProperty({ type: LastChangeBody, nullable: true }) lastChange!: LastChangeBody | null;
  @ApiProperty({ enum: ['view', 'correct'], isArray: true }) actions!: string[];
}
export class PointsMembersBody {
  @ApiProperty({ type: [PointsMemberBody] }) items!: PointsMemberBody[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty({ type: Number, nullable: true }) total!: number | null;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description: `The size of each view: ${POINTS_MEMBER_VIEWS.join(', ')}`,
  })
  counts!: Record<string, number>;
  @ApiProperty({ description: 'The points program is open in the Market' }) open!: boolean;
  @ApiProperty({ description: 'The search found more names than can be used: narrow it' })
  searchCapped!: boolean;
  @ApiProperty({
    enum: ['shown', 'hidden', 'unavailable'],
    description: 'hidden: the admin may not see customers; unavailable: names cannot be asked now',
  })
  names!: string;
}

class CorrectionBody {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'Below zero: taken' }) points!: number;
  @ApiProperty({ enum: CORRECTION_REASONS }) reason!: string;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Who made or approved it' })
  byName!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'The request a second admin approved' })
  systemRequestId!: string | null;
}
class PointsEntryBody {
  @ApiProperty({ description: 'Its number in the account, as a string' }) seq!: string;
  @ApiProperty({ enum: ENTRY_KINDS }) kind!: string;
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty(POINTS) availableDelta!: string;
  @ApiProperty(POINTS) pendingDelta!: string;
  @ApiProperty(POINTS) availableAfter!: string;
  @ApiProperty(POINTS) pendingAfter!: string;
  @ApiProperty({ type: String, nullable: true }) orderId!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'The activity or mission' })
  activity!: string | null;
  @ApiProperty({
    enum: INVITE_SIDES,
    nullable: true,
    description: 'The points of an invite: the buyer invited (referrer) or was the friend',
  })
  invite!: string | null;
  @ApiProperty({ description: 'Extra points a shop gave and pays for' }) shop!: boolean;
  @ApiProperty({ type: String, nullable: true, description: 'The kind of the reward' })
  reward!: string | null;
  @ApiProperty({ type: CorrectionBody, nullable: true }) correction!: CorrectionBody | null;
}
class UsedOfLimitBody {
  @ApiProperty() limit!: number;
  @ApiProperty() used!: number;
}
class CorrectionLimitsBody {
  @ApiProperty({ description: 'In one correction, also with a second admin' }) maxPoints!: number;
  @ApiProperty({ type: UsedOfLimitBody, description: 'This buyer, this month, all admins' })
  buyerMonth!: UsedOfLimitBody;
  @ApiProperty({ type: UsedOfLimitBody, description: 'This admin, this month, all buyers' })
  staffMonth!: UsedOfLimitBody;
}
export class PointsMemberViewBody {
  @ApiProperty({ type: PointsMemberBody }) member!: PointsMemberBody;
  @ApiProperty(MINOR) worthMinor!: string | null;
  @ApiProperty({ description: 'ISO 4217' }) currency!: string;
  @ApiProperty() open!: boolean;
  @ApiProperty({
    enum: ['shown', 'hidden', 'unavailable'],
    description: 'hidden: the admin may not see customers; unavailable: names cannot be asked now',
  })
  names!: string;
  @ApiProperty({ type: [PointsEntryBody] }) entries!: PointsEntryBody[];
  @ApiProperty({ type: String, nullable: true, description: 'The `before` of the next page' })
  next!: string | null;
  @ApiProperty({
    type: CorrectionLimitsBody,
    nullable: true,
    description: 'What this admin may correct alone; null: nothing',
  })
  limits!: CorrectionLimitsBody | null;
}

export class CorrectPointsRequest {
  @ApiProperty({ description: 'Whole points, not zero; below zero takes them' }) points!: number;
  @ApiProperty({ enum: CORRECTION_REASONS }) reason!: string;
  @ApiProperty({ description: `1 to ${CORRECTION_NOTE_MAX} characters, for the admins` })
  note!: string;
  @ApiProperty({ description: 'A UUID for one press: sent again, nothing is corrected twice' })
  requestKey!: string;
}
class FiledRequestBody {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'Shown as SR-<number>' }) number!: number;
}
export class CorrectionOutcomeBody {
  @ApiProperty({ description: 'False: it waits for a second admin' }) corrected!: boolean;
  @ApiProperty({ description: 'The usable points now, as a string' }) available!: string;
  @ApiProperty({ type: FiledRequestBody, nullable: true }) request!: FiledRequestBody | null;
}

export class ExportPointsMembersRequest {
  @ApiProperty({ enum: ['csv', 'xlsx'] }) format!: string;
  @ApiProperty({ required: false, description: 'Comma-separated optional columns' })
  columns?: string;
  @ApiProperty({ required: false, type: [String], description: 'Account ids, at most 200' })
  rowIds?: string[];
  @ApiProperty({ required: false, enum: POINTS_MEMBER_VIEWS }) view?: string;
  @ApiProperty({ required: false }) q?: string;
  @ApiProperty({ required: false }) minPoints?: string;
  @ApiProperty({ required: false }) maxPoints?: string;
  @ApiProperty({ required: false }) minPending?: string;
  @ApiProperty({ required: false }) joinedFrom?: string;
  @ApiProperty({ required: false }) joinedTo?: string;
  @ApiProperty({ required: false }) sort?: string;
  @ApiProperty({ required: false }) direction?: string;
}

class PointsMovedBody {
  @ApiProperty({ format: 'date', description: 'The first day of the month in the Market' })
  month!: string;
  @ApiProperty(POINTS) given!: string;
  @ApiProperty(POINTS) used!: string;
  @ApiProperty({ description: 'Taken back with refunds, as a string' }) takenBack!: string;
  @ApiProperty({
    description:
      'Ended unused, as a string, less what refunds of such points undid: it may be below zero',
  })
  ended!: string;
  @ApiProperty(POINTS) correctedUp!: string;
  @ApiProperty(POINTS) correctedDown!: string;
}
export class LiabilityAlertBody {
  @ApiProperty() version!: number;
  @ApiProperty({ type: String, nullable: true, description: 'Minor units; null: no warning' })
  levelMinor!: string | null;
}
export class PointsLiabilityBody {
  @ApiProperty() open!: boolean;
  @ApiProperty({ description: 'ISO 4217' }) currency!: string;
  @ApiProperty({ description: 'Usable points and those of rewards being made, as a string' })
  owed!: string;
  @ApiProperty(MINOR) owedMinor!: string | null;
  @ApiProperty(POINTS) usable!: string;
  @ApiProperty({ description: 'Taken for rewards that are still being made, as a string' })
  held!: string;
  @ApiProperty({ description: 'Not owed yet: the order can still be sent back; as a string' })
  pending!: string;
  @ApiProperty(MINOR) pendingMinor!: string | null;
  @ApiProperty({
    description: 'What buyers are below zero, all together; zero or less, as a string',
  })
  short!: string;
  @ApiProperty({ type: LiabilityAlertBody }) alert!: LiabilityAlertBody;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'The level is reached; null: unknown',
  })
  passed!: boolean | null;
  @ApiProperty({ type: [PointsMovedBody], description: 'This month so far, then the last one' })
  months!: PointsMovedBody[];
  @ApiProperty({ format: 'date-time' }) at!: string;
}
export class SetLiabilityAlertRequest {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Minor units, as a string; null: never',
  })
  levelMinor!: string | null;
  @ApiProperty({ description: 'The `alert.version` the page was filled from; 0 before the first' })
  expectedVersion!: number;
}

function memberBody(member: MemberView['member']): PointsMemberBody {
  return {
    accountId: member.accountId,
    name: member.name,
    email: member.email,
    available: member.available.toString(),
    pending: member.pending.toString(),
    joinedAt: member.joinedAt?.toString() ?? null,
    closedAt: member.closedAt?.toString() ?? null,
    lastChange: member.lastChange && {
      kind: member.lastChange.kind,
      at: member.lastChange.at.toString(),
    },
    actions: [...member.actions],
  };
}

export const pointsMembersBody = ({ items, ...page }: MemberListPage): PointsMembersBody => ({
  ...page,
  items: items.map(memberBody),
});

export const pointsMemberViewBody = (view: MemberView): PointsMemberViewBody => ({
  member: memberBody(view.member),
  worthMinor: view.worthMinor?.toString() ?? null,
  currency: view.currency,
  open: view.open,
  names: view.names,
  entries: view.entries.map((entry) => ({
    seq: entry.seq.toString(),
    kind: entry.kind,
    at: entry.at.toString(),
    availableDelta: entry.availableDelta.toString(),
    pendingDelta: entry.pendingDelta.toString(),
    availableAfter: entry.availableAfter.toString(),
    pendingAfter: entry.pendingAfter.toString(),
    orderId: entry.orderId,
    activity: entry.activity,
    invite: entry.invite,
    shop: entry.shop,
    reward: entry.reward,
    correction: entry.correction && {
      id: entry.correction.id,
      points: entry.correction.points,
      reason: entry.correction.reason,
      note: entry.correction.note,
      byName: entry.correctedByName,
      systemRequestId: entry.correction.systemRequestId,
    },
  })),
  next: view.next?.toString() ?? null,
  limits: view.limits,
});

export const correctionOutcomeBody = (outcome: CorrectionOutcome): CorrectionOutcomeBody => ({
  corrected: outcome.correction !== null,
  available: outcome.available.toString(),
  request: outcome.request,
});

export const liabilityAlertBody = (alert: LiabilityAlert): LiabilityAlertBody => ({
  version: alert.version,
  levelMinor: alert.levelMinor?.toString() ?? null,
});

export const pointsLiabilityBody = (report: LiabilityReport): PointsLiabilityBody => ({
  open: report.open,
  currency: report.currency,
  owed: report.owed.toString(),
  owedMinor: report.owedMinor?.toString() ?? null,
  usable: report.totals.usable.toString(),
  held: report.totals.held.toString(),
  pending: report.totals.pending.toString(),
  pendingMinor: report.pendingMinor?.toString() ?? null,
  short: report.totals.short.toString(),
  alert: liabilityAlertBody(report.alert),
  passed: report.passed,
  months: report.months.map(({ month, moved }) => ({
    month,
    given: moved.given.toString(),
    used: moved.used.toString(),
    takenBack: moved.takenBack.toString(),
    ended: moved.ended.toString(),
    correctedUp: moved.correctedUp.toString(),
    correctedDown: moved.correctedDown.toString(),
  })),
  at: report.at.toString(),
});
