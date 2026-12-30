import { Body, Controller, Get, Header, HttpCode, Logger, Param, Post, Req } from '@nestjs/common';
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
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  limitAnswerOf,
  limitBodyOf,
  LimitCancelRequest,
  LimitChangeRequest,
  LimitDecidedDto,
  limitDecidedBody,
  limitHistoryBody,
  LimitHistoryDto,
  limitsBody,
  LimitsDto,
} from '../../../platform/dated-limits';
import { ApprovePointsLimit } from '../application/use-cases/approve-points-limit.use-case';
import { CancelPointsLimit } from '../application/use-cases/cancel-points-limit.use-case';
import { ChangePointsLimit } from '../application/use-cases/change-points-limit.use-case';
import { ViewPointsLimitHistory } from '../application/use-cases/view-points-limit-history.use-case';
import { ViewPointsLimits } from '../application/use-cases/view-points-limits.use-case';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied' };
const CODE = {
  ...ERROR,
  description: 'access.denied, request.csrf or second-factor.required (details.actionKey)',
};
const NOT_FOUND = { ...ERROR, description: 'limit.not-found' };
const UNAVAILABLE = { ...ERROR, description: 'access.unavailable' };

/**
 * The limits of the points program for admins (Marketing > Points program). Raising what an admin gives
 * by hand needs a second admin. Thin adapters: each use case does its work behind its gate.
 */
@ApiTags('loyalty')
@RoutePopulation('admin')
@ReadsSession()
@Controller('loyalty/admin/limits')
export class PointsLimitsController {
  readonly #logger = new Logger('PointsLimitsController');

  constructor(
    private readonly view: ViewPointsLimits,
    private readonly history: ViewPointsLimitHistory,
    private readonly change: ChangePointsLimit,
    private readonly approve: ApprovePointsLimit,
    private readonly cancel: CancelPointsLimit,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The limits of the points program (admin)',
    description:
      'Needs loyalty.program.view. For each: the amount in force, the lowest and highest amount the ' +
      'platform allows, and the change that waits for its start.',
  })
  @ApiOkResponse({ type: LimitsDto })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  async read(@Call() context: CallContext) {
    const result = await this.view.execute(context);
    return limitsBody(
      limitAnswerOf(this.#logger, 'loyalty.view-points-limits-route', context, result),
    );
  }

  @Get('history')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The changes of the limits of the points program (admin)',
    description:
      'Needs loyalty.program.view. The latest 100, newest first, with who, when and why.',
  })
  @ApiOkResponse({ type: LimitHistoryDto })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  async changes(@Call() context: CallContext) {
    const result = await this.history.execute(context);
    return limitHistoryBody(
      limitAnswerOf(this.#logger, 'loyalty.view-points-limit-history-route', context, result),
    );
  }

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Change a limit of the points program (admin)',
    description:
      'Needs loyalty.program.publish (protected), a reason and a fresh two-step code given for ' +
      '`<setting>:<amount>:<followsId or file>` (action loyalty.points-limit.change). A change in the ' +
      'direction named by `waits` starts 72 hours later, or, with `secondAdmin`, 72 hours after a second ' +
      'admin approved it; any other at once. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: LimitChangeRequest })
  @ApiOkResponse({ type: LimitDecidedDto })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'conflict.stale (it changed since you read it) or limit.pending (one change waits)',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async save(@Call() context: CallContext, @Req() request: Request, @Body() raw: unknown) {
    const body = limitBodyOf(request, raw, ['setting', 'amount', 'followsId', 'reason']);
    const result = await this.change.execute(context, {
      setting: body.setting,
      amount: body.amount,
      followsId: body.followsId,
      reason: body.reason,
    });
    return limitDecidedBody(
      limitAnswerOf(this.#logger, 'loyalty.change-points-limit-route', context, result),
    );
  }

  @Post(':changeId/approve')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Approve a change of a limit of the points program (admin)',
    description:
      'Needs loyalty.program.publish (protected) and a fresh two-step code given for the id of the change ' +
      '(action loyalty.points-limit.approve). Only an admin other than the one who asked, and both ' +
      'must have held the role for 3 days. It starts 72 hours later. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'changeId', format: 'uuid' })
  @ApiOkResponse({ type: LimitDecidedDto })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale or limit.second-admin-*' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async agree(
    @Call() context: CallContext,
    @Param('changeId') id: string,
    @Req() request: Request,
    @Body() raw: unknown,
  ) {
    limitBodyOf(request, raw, []);
    const result = await this.approve.execute(context, { id });
    return limitDecidedBody(
      limitAnswerOf(this.#logger, 'loyalty.approve-points-limit-route', context, result),
    );
  }

  @Post(':changeId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Cancel a change of a limit of the points program (admin)',
    description:
      'Needs loyalty.program.publish (protected), a reason and a fresh two-step code given for the id of ' +
      'the change (action loyalty.points-limit.cancel). Until a minute before its start. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'changeId', format: 'uuid' })
  @ApiBody({ type: LimitCancelRequest })
  @ApiOkResponse({ type: LimitDecidedDto })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale or limit.started' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async revoke(
    @Call() context: CallContext,
    @Param('changeId') id: string,
    @Req() request: Request,
    @Body() raw: unknown,
  ) {
    const { reason } = limitBodyOf(request, raw, ['reason']);
    const result = await this.cancel.execute(context, { id, reason });
    return limitDecidedBody(
      limitAnswerOf(this.#logger, 'loyalty.cancel-points-limit-route', context, result),
    );
  }
}
