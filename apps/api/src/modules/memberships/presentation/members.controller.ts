import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp, type AccessDenied } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { writeChunks } from '../../../platform/list-export';
import { ExportMembers } from '../application/use-cases/export-members.use-case';
import { GrantMember } from '../application/use-cases/grant-member.use-case';
import { ListMemberMoves } from '../application/use-cases/list-member-moves.use-case';
import { ListMembers } from '../application/use-cases/list-members.use-case';
import { MoveMembers } from '../application/use-cases/move-members.use-case';
import { PauseMember } from '../application/use-cases/pause-member.use-case';
import { PreviewMemberMove } from '../application/use-cases/preview-member-move.use-case';
import { UndoMemberMove } from '../application/use-cases/undo-member-move.use-case';
import { ViewMember, type MembershipsFailure } from '../application/use-cases/view-member.use-case';
import {
  MEMBERSHIPS_MEMBER_EXPORT_STEP_UP,
  MEMBERSHIPS_MEMBER_GRANT_STEP_UP,
} from '../contracts/step-up';
import {
  GRANTS_PER_DAY,
  MEMBER_EXPORT_COLUMNS,
  MEMBER_LIST_SOURCES,
  MEMBER_LIST_VIEWS,
  MEMBER_SORT_KEYS,
  MOVE_MAX_MEMBERS,
} from '../domain/member-list';
import { PROGRAM_AUDIENCES } from '../domain/programs';
import { closedBody, closedQuery, refusal } from './http-answers';
import {
  ExportMembersRequest,
  GrantMemberRequest,
  GrantOutcomeBody,
  grantOutcomeBody,
  MemberBody,
  memberBody,
  MemberListBody,
  memberListBody,
  MemberMovesBody,
  memberMovesBody,
  MoveMembersRequest,
  MovePreviewBody,
  movePreviewBody,
  PausedBody,
  PauseMemberRequest,
  PreviewMoveRequest,
  UndoMoveBody,
} from './members.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const FORBIDDEN = { ...ERROR, description: 'access.denied' };
const WRITE_FORBIDDEN = {
  ...ERROR,
  description:
    'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
    'second-factor.enrolment-required',
};
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const NOT_FOUND = { ...ERROR, description: 'memberships.not-found' };
const UNAVAILABLE = {
  ...ERROR,
  description: 'memberships.unavailable (names could not be asked) or access.unavailable',
};
const TOO_LARGE = { ...ERROR, description: 'batch.too-large (details.max, total)' };
const CONFLICT = {
  ...ERROR,
  description:
    'memberships.conflict (changed meanwhile), or memberships.grant-limit (details.limit, used) ' +
    'where the Market has nobody to review more',
};
const GRANT_NOTE =
  ' Needs memberships.member.view and the protected memberships.member.grant; refused in an ' +
  'acting-as session. Buyers only. Audited.';
const CODE_NOTE = ` Spends a fresh two-step code for \`${MEMBERSHIPS_MEMBER_GRANT_STEP_UP}\`.`;
const LIMIT_NOTE =
  ` An admin gives at most ${GRANTS_PER_DAY} members a day a plan; what goes over is not done but ` +
  'filed in System requests for a second admin (`request`).';

const FILTERS = [
  'view',
  'q',
  'programId',
  'planId',
  'source',
  'untilFrom',
  'untilTo',
  'minSpend',
  'maxSpend',
  'minOrders',
  'sort',
  'direction',
] as const;

/** The numbers of a query string; what is no whole number is refused by the list itself. */
const withNumbers = (query: Record<string, unknown>): Record<string, unknown> => {
  const out = { ...query };
  for (const key of ['page', 'pageSize']) {
    if (typeof out[key] === 'string') out[key] = /^\d{1,6}$/.test(out[key]) ? Number(out[key]) : -1;
  }
  return out;
};

/**
 * The members of the Market's programs (membership plan v5.2 section 14; build PR 1.2): the Members
 * super list with its export, one member, and what an admin does to buyers. Admin only.
 */
@ApiTags('memberships')
@RoutePopulation('admin')
@ReadsSession()
@Controller('memberships/admin/members')
export class AdminMembersController {
  readonly #logger = new Logger('AdminMembersController');

  constructor(
    private readonly list: ListMembers,
    private readonly exportMembers: ExportMembers,
    private readonly view: ViewMember,
    private readonly grant: GrantMember,
    private readonly preview: PreviewMemberMove,
    private readonly move: MoveMembers,
    private readonly undo: UndoMemberMove,
    private readonly moves: ListMemberMoves,
    private readonly pause: PauseMember,
  ) {}

  /** The value of a use case, never cached; its refusal as the HTTP error. */
  private answer<T>(
    context: CallContext,
    response: Response,
    result: Result<T, MembershipsFailure | AccessDenied>,
  ): T {
    response.setHeader('Cache-Control', 'no-store');
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Get()
  @ApiOperation({
    summary: 'The members of the programs, buyers and sellers (admin super list)',
    description:
      'Needs memberships.member.view. `q` is a part of the name (2 to 80 characters) or a member id; ' +
      'buyers are found by name only for an admin who may see customers. `untilFrom` and `untilTo` ' +
      'are instants; spend is in minor units. `paging` is pages (default, with a total, at most ' +
      '1,000,000 rows deep) or prev-next. A name cannot be sorted by: it is kept by its owner. The rows ' +
      'are personal data.',
  })
  @ApiQuery({ name: 'view', required: false, enum: MEMBER_LIST_VIEWS })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'programId', required: false })
  @ApiQuery({ name: 'planId', required: false })
  @ApiQuery({ name: 'source', required: false, enum: MEMBER_LIST_SOURCES })
  @ApiQuery({ name: 'untilFrom', required: false })
  @ApiQuery({ name: 'untilTo', required: false })
  @ApiQuery({ name: 'minSpend', required: false })
  @ApiQuery({ name: 'maxSpend', required: false })
  @ApiQuery({ name: 'minOrders', required: false })
  @ApiQuery({ name: 'sort', required: false, enum: MEMBER_SORT_KEYS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: MemberListBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async listMembers(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const invalid = closedQuery(query, [...FILTERS, 'page', 'pageSize', 'paging']);
    if (invalid !== null) throw invalid;
    return memberListBody(
      this.answer(context, response, await this.list.execute(context, withNumbers(query))),
    );
  }

  // The fixed paths come before `:memberId`, so none is read as an id.
  @Get('bulk-moves')
  @ApiOperation({
    summary: 'The newest bulk moves, to take one back (admin)',
    description: 'Needs memberships.member.view.',
  })
  @ApiOkResponse({ type: MemberMovesBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(FORBIDDEN)
  async listMoves(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    return memberMovesBody(this.answer(context, response, await this.moves.execute(context, {})));
  }

  @Post('export')
  @HttpCode(200)
  @RequiresStepUp(MEMBERSHIPS_MEMBER_EXPORT_STEP_UP)
  @ApiOperation({
    summary: 'The members as a CSV or XLSX file (admin)',
    description:
      'Needs memberships.member.view and the protected memberships.member.export, and spends a fresh ' +
      `two-step code for \`${MEMBERSHIPS_MEMBER_EXPORT_STEP_UP}\`. The rows are \`rowIds\` (at most ` +
      '200) or what the filters of the list match, at most 10,000. `columns` is a comma-separated ' +
      `list of ${MEMBER_EXPORT_COLUMNS.join(', ')}; member, type and level are always there. CSV: a ` +
      'text cell that starts with = + - @ gets a leading quote. Audited with the admin and the count.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ExportMembersRequest })
  @ApiOkResponse({ description: 'members-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiPayloadTooLargeResponse(TOO_LARGE)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
    @Body() body: unknown,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, [...FILTERS, 'format', 'columns', 'rowIds']);
    if (invalid !== null) throw invalid;
    const result = await this.exportMembers.execute(context, body as Record<string, unknown>);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      this.#logger.warn({
        msg: 'memberships.export-members',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Post('bulk-move/preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'What a bulk move would do, before it is made (admin)',
    description: 'Writes nothing and asks for no code.' + GRANT_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PreviewMoveRequest })
  @ApiOkResponse({ type: MovePreviewBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiPayloadTooLargeResponse(TOO_LARGE)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async previewMove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['planId', 'until', 'memberIds']);
    if (invalid !== null) throw invalid;
    return movePreviewBody(
      this.answer(context, response, await this.preview.execute(context, body as object)),
    );
  }

  @Post('bulk-move')
  @HttpCode(200)
  @RequiresStepUp(MEMBERSHIPS_MEMBER_GRANT_STEP_UP)
  @ApiOperation({
    summary: 'Put several buyers on a plan at once (admin)',
    description:
      `At most ${MOVE_MAX_MEMBERS} buyers, all or none. One who has as much already, or is paused, ` +
      'is skipped and not counted.' +
      LIMIT_NOTE +
      CODE_NOTE +
      GRANT_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: MoveMembersRequest })
  @ApiOkResponse({ type: GrantOutcomeBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  @ApiPayloadTooLargeResponse(TOO_LARGE)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async bulkMove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['planId', 'until', 'reason', 'memberIds']);
    if (invalid !== null) throw invalid;
    return grantOutcomeBody(
      this.answer(context, response, await this.move.execute(context, body as object)),
    );
  }

  @Post('bulk-moves/:moveId/undo')
  @HttpCode(200)
  @RequiresStepUp(MEMBERSHIPS_MEMBER_GRANT_STEP_UP)
  @ApiOperation({
    summary: 'Take a bulk move back at once (admin)',
    description:
      'Its grants end and those it replaced come back for the time they had left. A buyer whose ' +
      'grant changed since is left alone.' +
      CODE_NOTE +
      GRANT_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'moveId' })
  @ApiOkResponse({ type: UndoMoveBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'memberships.move-undone or .conflict' })
  async undoMove(
    @Call() context: CallContext,
    @Param('moveId') moveId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, []);
    if (invalid !== null) throw invalid;
    return this.answer(
      context,
      response,
      await this.undo.execute(context, { moveId }),
    ) satisfies UndoMoveBody;
  }

  @Get(':memberId')
  @ApiOperation({
    summary: 'One buyer or seller with its plans, what gives them and the last changes (admin)',
    description:
      'Needs memberships.member.view. A buyer in no program answers without rows, for an admin who ' +
      'may see customers.',
  })
  @ApiParam({ name: 'memberId' })
  @ApiQuery({ name: 'audience', required: false, enum: PROGRAM_AUDIENCES })
  @ApiOkResponse({ type: MemberBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  async member(
    @Call() context: CallContext,
    @Param('memberId') memberId: string,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const invalid = closedQuery(query, ['audience']);
    if (invalid !== null) throw invalid;
    return memberBody(
      this.answer(
        context,
        response,
        await this.view.execute(context, { memberId, audience: query.audience }),
      ),
    );
  }

  @Post(':memberId/grant')
  @HttpCode(200)
  @RequiresStepUp(MEMBERSHIPS_MEMBER_GRANT_STEP_UP)
  @ApiOperation({
    summary: 'Give a buyer a plan until a day (admin)',
    description:
      'It takes the place of a plan an admin gave before; one the buyer reached or bought goes on ' +
      'beside it. A plan that would add nothing is validation.failed (planId: has-as-much or paused).' +
      LIMIT_NOTE +
      CODE_NOTE +
      GRANT_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'memberId' })
  @ApiBody({ type: GrantMemberRequest })
  @ApiOkResponse({ type: GrantOutcomeBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async grantMember(
    @Call() context: CallContext,
    @Param('memberId') memberId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['planId', 'until', 'reason']);
    if (invalid !== null) throw invalid;
    return grantOutcomeBody(
      this.answer(
        context,
        response,
        await this.grant.execute(context, { ...(body as object), memberId }),
      ),
    );
  }

  // Not guarded by the route: only a resume spends a code, inside the use case.
  @Post(':memberId/pause')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pause a program for one buyer, or resume it (admin)',
    description:
      'While paused the buyer has no plan of the program; levels and grants run on. Only a resume ' +
      'spends a two-step code (memberships.member.grant); pausing takes access away and needs none.' +
      GRANT_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'memberId' })
  @ApiBody({ type: PauseMemberRequest })
  @ApiOkResponse({ type: PausedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'memberships.conflict' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async pauseMember(
    @Call() context: CallContext,
    @Param('memberId') memberId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['programId', 'paused', 'reason']);
    if (invalid !== null) throw invalid;
    return this.answer(
      context,
      response,
      await this.pause.execute(context, { ...(body as object), memberId }),
    ) satisfies PausedBody;
  }
}
