import { ApiProperty } from '@nestjs/swagger';
import type { MemberListPage } from '../application/use-cases/list-members.use-case';
import type { GrantOutcome } from '../application/use-cases/grant-member.use-case';
import type { MoveView } from '../application/use-cases/list-member-moves.use-case';
import type { MovePreview } from '../application/use-cases/preview-member-move.use-case';
import type { MemberView } from '../application/use-cases/view-member.use-case';
import {
  GRANT_MAX_DAYS,
  GRANTS_PER_DAY,
  MEMBER_LIST_SOURCES,
  MEMBER_LIST_VIEWS,
  MEMBER_ROW_ACTIONS,
  MOVE_MAX_MEMBERS,
} from '../domain/member-list';
import { PROGRAM_AUDIENCES, PROGRAM_STATUSES } from '../domain/programs';
import { REASON_MAX_LENGTH } from '../domain/reason';

// The HTTP shapes of the Members list. Names and addresses are personal data: every answer is
// `Cache-Control: no-store`, and nothing here is logged.

const SOURCES = MEMBER_LIST_SOURCES.filter((source) => source !== 'none');
const DATE = { type: String, nullable: true, format: 'date-time' } as const;

class PlanNameBody {
  @ApiProperty() id!: string;
  @ApiProperty() key!: string;
  @ApiProperty() name!: string;
}
class ProgramNameBody {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}
class MemberPauseBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty() reason!: string;
}
class MemberActivityBody {
  @ApiProperty({ description: 'The days it covers, from the live plans' }) days!: number;
  @ApiProperty({ description: 'Minor units, as a string' }) spendMinor!: string;
  @ApiProperty({ description: 'ISO 4217' }) currency!: string;
  @ApiProperty() orders!: number;
}
export class MemberRowBody {
  @ApiProperty({ description: '`<programId>:<memberId>`' }) rowId!: string;
  @ApiProperty({ description: 'The customer account or the seller' }) memberId!: string;
  @ApiProperty({ enum: PROGRAM_AUDIENCES }) audience!: string;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ type: ProgramNameBody }) program!: ProgramNameBody;
  @ApiProperty({ type: PlanNameBody, nullable: true }) plan!: PlanNameBody | null;
  @ApiProperty({ enum: SOURCES, nullable: true }) source!: string | null;
  @ApiProperty(DATE) since!: string | null;
  @ApiProperty(DATE) until!: string | null;
  @ApiProperty({ type: MemberPauseBody, nullable: true }) pause!: MemberPauseBody | null;
  @ApiProperty({
    type: MemberActivityBody,
    nullable: true,
    description: 'As the last evaluation read it; null before the first',
  })
  activity!: MemberActivityBody | null;
  @ApiProperty({ enum: MEMBER_ROW_ACTIONS, isArray: true }) actions!: string[];
}
class PlanMembersBody {
  @ApiProperty({ enum: SOURCES }) source!: string;
  @ApiProperty() count!: number;
}
class PlanOptionBody {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() rank!: number;
  @ApiProperty({ description: 'An admin may give it to a buyer' }) grantable!: boolean;
  @ApiProperty({ type: [PlanMembersBody] }) members!: PlanMembersBody[];
}
export class ProgramOptionBody {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: PROGRAM_AUDIENCES }) audience!: string;
  @ApiProperty({ enum: PROGRAM_STATUSES }) status!: string;
  @ApiProperty() timeZone!: string;
  @ApiProperty({ type: [PlanOptionBody] }) plans!: PlanOptionBody[];
}
export class MemberListBody {
  @ApiProperty({ type: [MemberRowBody] }) items!: MemberRowBody[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty({ type: Number, nullable: true }) total!: number | null;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description: `The size of each view: ${MEMBER_LIST_VIEWS.join(', ')}`,
  })
  counts!: Record<string, number>;
  @ApiProperty({ type: [ProgramOptionBody] }) programs!: ProgramOptionBody[];
  @ApiProperty({ description: 'The search found more names than can be used: narrow it' })
  searchCapped!: boolean;
  @ApiProperty({ description: 'The admin may not see customers, so buyers have no name' })
  buyerNamesHidden!: boolean;
  @ApiProperty({ description: 'ISO 4217: what `minSpend` and `maxSpend` count in' })
  currency!: string;
}

class MemberSourceBody {
  @ApiProperty() programId!: string;
  @ApiProperty({ type: PlanNameBody, nullable: true }) plan!: PlanNameBody | null;
  @ApiProperty({ enum: SOURCES }) kind!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty(DATE) endsAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
}
class MemberChangeBody {
  @ApiProperty({ type: PlanNameBody, nullable: true }) from!: PlanNameBody | null;
  @ApiProperty({ type: PlanNameBody, nullable: true }) to!: PlanNameBody | null;
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty() byAdmin!: boolean;
}
export class MemberBody {
  @ApiProperty() memberId!: string;
  @ApiProperty({ enum: PROGRAM_AUDIENCES }) audience!: string;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty({ type: [MemberRowBody] }) rows!: MemberRowBody[];
  @ApiProperty({ type: [ProgramOptionBody] }) programs!: ProgramOptionBody[];
  @ApiProperty({ type: [MemberSourceBody] }) sources!: MemberSourceBody[];
  @ApiProperty({ type: [MemberChangeBody] }) changes!: MemberChangeBody[];
  @ApiProperty() mayGrant!: boolean;
}

const UNTIL = {
  description: `The last day of the plan in the program's zone, today to ${GRANT_MAX_DAYS} days ahead`,
  example: '2027-03-24',
} as const;
const REASON = { description: `1 to ${REASON_MAX_LENGTH} characters` } as const;

export class GrantMemberRequest {
  @ApiProperty() planId!: string;
  @ApiProperty(UNTIL) until!: string;
  @ApiProperty(REASON) reason!: string;
}
export class PreviewMoveRequest {
  @ApiProperty() planId!: string;
  @ApiProperty(UNTIL) until!: string;
  @ApiProperty({ type: [String], maxItems: MOVE_MAX_MEMBERS }) memberIds!: string[];
}
export class MoveMembersRequest extends PreviewMoveRequest {
  @ApiProperty(REASON) reason!: string;
}
export class PauseMemberRequest {
  @ApiProperty() programId!: string;
  @ApiProperty() paused!: boolean;
  @ApiProperty({ required: false, description: 'To pause: 1 to 500 characters; never to resume' })
  reason?: string;
}
export class PausedBody {
  @ApiProperty() paused!: boolean;
}
export class ExportMembersRequest {
  @ApiProperty({ required: false, enum: ['csv', 'xlsx'] }) format?: string;
  @ApiProperty({ required: false, description: 'Comma-separated, in the order shown' })
  columns?: string;
  @ApiProperty({ required: false, type: [String], description: 'Chosen rows, at most 200' })
  rowIds?: string[];
}

class ReviewRefBody {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'Shown as SR-<number>' }) number!: number;
}
export class GrantOutcomeBody {
  @ApiProperty({ type: String, nullable: true, description: 'To undo a bulk move with' })
  moveId!: string | null;
  @ApiProperty() moved!: number;
  @ApiProperty({ description: 'Left as they were: paused, or have as much already' })
  skipped!: number;
  @ApiProperty({
    type: ReviewRefBody,
    nullable: true,
    description: `Over ${GRANTS_PER_DAY} members a day: nothing was given, a second admin decides`,
  })
  request!: ReviewRefBody | null;
}
class MoveFromBody {
  @ApiProperty({ type: PlanNameBody, nullable: true }) plan!: PlanNameBody | null;
  @ApiProperty() members!: number;
}
class MoveLimitBody {
  @ApiProperty() perDay!: number;
  @ApiProperty() used!: number;
}
class MoveSkippedBody {
  @ApiProperty() paused!: number;
  @ApiProperty() hasAsMuch!: number;
}
export class MovePreviewBody {
  @ApiProperty({ type: PlanNameBody }) plan!: PlanNameBody;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty({ description: 'How many would change' }) members!: number;
  @ApiProperty() up!: number;
  @ApiProperty() down!: number;
  @ApiProperty({ description: 'On the plan already, with a new end' }) newEnd!: number;
  @ApiProperty({ type: MoveSkippedBody }) skipped!: MoveSkippedBody;
  @ApiProperty({ type: [MoveFromBody] }) from!: MoveFromBody[];
  @ApiProperty({ type: MoveLimitBody }) limit!: MoveLimitBody;
  @ApiProperty() needsReview!: boolean;
}
class MemberMoveBody {
  @ApiProperty() id!: string;
  @ApiProperty({ type: ProgramNameBody, nullable: true }) program!: ProgramNameBody | null;
  @ApiProperty({ type: PlanNameBody, nullable: true }) plan!: PlanNameBody | null;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty() reason!: string;
  @ApiProperty() members!: number;
  @ApiProperty({ format: 'date-time' }) movedAt!: string;
  @ApiProperty({ description: 'A second admin approved it' }) reviewed!: boolean;
  @ApiProperty(DATE) undoneAt!: string | null;
}
export class MemberMovesBody {
  @ApiProperty({ type: [MemberMoveBody] }) moves!: MemberMoveBody[];
}
export class UndoMoveBody {
  @ApiProperty() undone!: number;
  @ApiProperty({ description: 'Changed since, so left alone' }) left!: number;
}

type Row = MemberListPage['items'][number];
type Program = MemberListPage['programs'][number];
const text = (value: { toString(): string } | null): string | null => value?.toString() ?? null;

const rowBody = (row: Row): MemberRowBody => ({
  ...row,
  since: text(row.since),
  until: text(row.until),
  pause: row.pause === null ? null : { at: row.pause.at.toString(), reason: row.pause.reason },
  activity:
    row.activity === null
      ? null
      : { ...row.activity, spendMinor: row.activity.spendMinor.toString() },
  actions: [...row.actions],
});
const programBody = (program: Program): ProgramOptionBody => ({
  ...program,
  plans: program.plans.map((plan) => ({ ...plan, members: [...plan.members] })),
});

export const memberListBody = (page: MemberListPage): MemberListBody => ({
  ...page,
  items: page.items.map(rowBody),
  counts: { ...page.counts },
  programs: page.programs.map(programBody),
});

export const memberBody = (view: MemberView): MemberBody => ({
  ...view,
  rows: view.rows.map(rowBody),
  programs: view.programs.map(programBody),
  sources: view.sources.map((source) => ({
    ...source,
    startsAt: source.startsAt.toString(),
    endsAt: text(source.endsAt),
  })),
  changes: view.changes.map((change) => ({ ...change, at: change.at.toString() })),
});

export const grantOutcomeBody = (outcome: GrantOutcome): GrantOutcomeBody => ({ ...outcome });

export const movePreviewBody = (preview: MovePreview): MovePreviewBody => ({
  ...preview,
  endsAt: preview.endsAt.toString(),
  skipped: { paused: preview.skipped.paused, hasAsMuch: preview.skipped['has-as-much'] },
  from: preview.from.map((entry) => ({ ...entry })),
});

export const memberMovesBody = (moves: readonly MoveView[]): MemberMovesBody => ({
  moves: moves.map(
    ({ id, program, plan, endsAt, reason, members, movedAt, requestId, undone }) => ({
      id,
      program,
      plan,
      endsAt: endsAt.toString(),
      reason,
      members,
      movedAt: movedAt.toString(),
      reviewed: requestId !== null,
      undoneAt: text(undone?.at ?? null),
    }),
  ),
});
