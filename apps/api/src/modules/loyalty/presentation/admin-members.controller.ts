import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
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
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { writeChunks } from '../../../platform/list-export';
import { CorrectPoints } from '../application/use-cases/correct-points.use-case';
import { ExportPointsMembers } from '../application/use-cases/export-points-members.use-case';
import { ListPointsMembers } from '../application/use-cases/list-points-members.use-case';
import { SetLiabilityAlert } from '../application/use-cases/set-liability-alert.use-case';
import { ViewPointsLiability } from '../application/use-cases/view-points-liability.use-case';
import { ViewPointsMember } from '../application/use-cases/view-points-member.use-case';
import {
  POINTS_MEMBER_EXPORT_COLUMNS,
  POINTS_MEMBER_SORTS,
  POINTS_MEMBER_VIEWS,
} from '../domain/member-points';
import {
  CorrectionOutcomeBody,
  CorrectPointsRequest,
  ExportPointsMembersRequest,
  LiabilityAlertBody,
  PointsLiabilityBody,
  PointsMembersBody,
  PointsMemberViewBody,
  SetLiabilityAlertRequest,
  correctionOutcomeBody,
  liabilityAlertBody,
  pointsLiabilityBody,
  pointsMembersBody,
  pointsMemberViewBody,
} from './admin-members.dto';
import { closed, closedBody, settle } from './http-answers';

const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied' };
const CODE_DENIED = {
  ...ERROR,
  description:
    'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
    'second-factor.enrolment-required',
};
const UNAVAILABLE = {
  ...ERROR,
  description: 'loyalty.unavailable: no points program in the Market, or names cannot be asked',
};
const CSRF = { name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' };
const NO_STORE = ['Cache-Control', 'no-store'] as const;
const FILTERS = [
  'view',
  'q',
  'minPoints',
  'maxPoints',
  'minPending',
  'joinedFrom',
  'joinedTo',
  'sort',
  'direction',
];

/** The numbers of a query string; what is no whole number is refused by the list itself. */
const withNumbers = (query: Record<string, unknown>): Record<string, unknown> => {
  const out = { ...query };
  for (const key of ['page', 'pageSize']) {
    if (typeof out[key] === 'string') out[key] = /^\d{1,6}$/.test(out[key]) ? Number(out[key]) : -1;
  }
  return out;
};

/**
 * The buyers who have points, what an admin corrects by hand, and what is owed as points (marketing
 * plan section 10, PR 6.6). Admin only.
 */
@ApiTags('loyalty')
@RoutePopulation('admin')
@ReadsSession()
@Controller('loyalty/admin')
export class AdminPointsMembersController {
  readonly #logger = new Logger('AdminPointsMembersController');

  constructor(
    private readonly list: ListPointsMembers,
    private readonly exportMembers: ExportPointsMembers,
    private readonly view: ViewPointsMember,
    private readonly correct: CorrectPoints,
    private readonly liability: ViewPointsLiability,
    private readonly alert: SetLiabilityAlert,
  ) {}

  @Get('members')
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'The buyers with points (admin super list)',
    description:
      'Needs loyalty.member.view. `q` is a part of the name (2 to 80 characters, for an admin who may ' +
      'see customers) or an account id. `joinedFrom` and `joinedTo` are instants. `paging` is pages ' +
      '(default, with a total, at most 1,000,000 rows deep) or prev-next. A name cannot be sorted by: ' +
      'identity keeps it. Every view but `closed` leaves deleted accounts out. Personal data.',
  })
  @ApiQuery({ name: 'view', required: false, enum: POINTS_MEMBER_VIEWS })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'minPoints', required: false })
  @ApiQuery({ name: 'maxPoints', required: false })
  @ApiQuery({ name: 'minPending', required: false })
  @ApiQuery({ name: 'joinedFrom', required: false })
  @ApiQuery({ name: 'joinedTo', required: false })
  @ApiQuery({ name: 'sort', required: false, enum: POINTS_MEMBER_SORTS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: PointsMembersBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async members(@Call() context: CallContext, @Query() query: Record<string, unknown>) {
    const input = withNumbers(closed(query, [...FILTERS, 'page', 'pageSize', 'paging']));
    const result = await this.list.execute(context, input);
    return pointsMembersBody(settle(this.#logger, 'loyalty.members-route', context, result));
  }

  // The fixed path comes before `:accountId`, so it is not read as an id.
  @Post('members/export')
  @HttpCode(200)
  @ApiOperation({
    summary: 'The buyers with points as a CSV or XLSX file (admin)',
    description:
      'Needs loyalty.member.view and loyalty.member.export, and a fresh two-step code. The rows are ' +
      '`rowIds` (at most 200) or what the filters of the list match, at most 10,000. `columns` is a ' +
      `comma-separated list of ${POINTS_MEMBER_EXPORT_COLUMNS.join(', ')}; the member and the usable ` +
      'points are always there. Audited with the count, never the filter.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ExportPointsMembersRequest })
  @ApiOkResponse({ description: 'points-members-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
    @Body() body: unknown,
  ): Promise<void> {
    response.setHeader(...NO_STORE);
    const input = closedBody(request, body, [...FILTERS, 'format', 'columns', 'rowIds']);
    const result = await this.exportMembers.execute(context, input);
    const { filename, contentType, chunks } = settle(
      this.#logger,
      'loyalty.members-export-route',
      context,
      result,
    );
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      this.#logger.warn({
        msg: 'loyalty.members-export-route',
        outcome: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Get('members/:accountId')
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'One buyer: the points, how they came and went, and what may be corrected (admin)',
    description:
      'Needs loyalty.member.view. The entries are the newest first, 25 at a time; `before` is the ' +
      '`next` of a page. A customer without points answers zeros, for an admin who may see customers.',
  })
  @ApiParam({ name: 'accountId' })
  @ApiQuery({ name: 'before', required: false })
  @ApiOkResponse({ type: PointsMemberViewBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'loyalty.member-not-found' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async member(
    @Call() context: CallContext,
    @Param('accountId') accountId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { before } = closed(query, ['before']);
    const result = await this.view.execute(context, { accountId, before });
    return pointsMemberViewBody(settle(this.#logger, 'loyalty.member-route', context, result));
  }

  @Post('members/:accountId/corrections')
  @HttpCode(200)
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'Give a buyer points or take them by hand (admin)',
    description:
      'Needs loyalty.member.view and loyalty.points.correct, and a fresh two-step code; refused in an ' +
      'acting-as session and for the own account of the admin. Over a limit of the Market nothing is ' +
      'corrected: it is filed in System requests for a second admin (`request`). Points never go below ' +
      'zero by a correction. Audited; the note stays on the correction.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'accountId' })
  @ApiBody({ type: CorrectPointsRequest })
  @ApiOkResponse({ type: CorrectionOutcomeBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'loyalty.member-not-found, or loyalty.disabled: the program is not open',
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'loyalty.own-account, loyalty.not-enough-points, loyalty.correction-waiting (details.number: a ' +
      'request of this buyer waits already), loyalty.correction-limit (nobody can approve more) or ' +
      'idempotency.key-reused',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async correctPoints(
    @Call() context: CallContext,
    @Param('accountId') accountId: string,
    @Req() request: Request,
    @Body() body: unknown,
  ) {
    const input = closedBody(request, body, ['points', 'reason', 'note', 'requestKey']);
    const result = await this.correct.execute(context, { ...input, accountId });
    return correctionOutcomeBody(
      settle(this.#logger, 'loyalty.correct-points-route', context, result),
    );
  }

  @Get('liability')
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'What is owed to buyers as points, from the ledger (admin)',
    description:
      'Needs loyalty.program.view. Money is what the points give when every buyer takes the reward ' +
      'with the most money for them. Points that can still be sent back are apart.',
  })
  @ApiOkResponse({ type: PointsLiabilityBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async report(@Call() context: CallContext) {
    const result = await this.liability.execute(context, undefined);
    return pointsLiabilityBody(settle(this.#logger, 'loyalty.liability-route', context, result));
  }

  @Put('liability/alert')
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'Set from what amount owed the admins are warned (admin)',
    description:
      'Needs loyalty.program.publish; refused in an acting-as session. Asks for no code: it only ' +
      'warns. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SetLiabilityAlertRequest })
  @ApiOkResponse({ type: LiabilityAlertBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'loyalty.program-changed: read it again' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async setAlert(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    const input = closedBody(request, body, ['levelMinor', 'expectedVersion']);
    const result = await this.alert.execute(context, input);
    return liabilityAlertBody(
      settle(this.#logger, 'loyalty.liability-alert-route', context, result),
    );
  }
}
