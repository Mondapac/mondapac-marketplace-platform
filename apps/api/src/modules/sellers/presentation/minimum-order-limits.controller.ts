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
import { CancelMinimumOrderLimit } from '../application/use-cases/cancel-minimum-order-limit.use-case';
import { ChangeMinimumOrderLimit } from '../application/use-cases/change-minimum-order-limit.use-case';
import { ViewMinimumOrderLimitHistory } from '../application/use-cases/view-minimum-order-limit-history.use-case';
import { ViewMinimumOrderLimits } from '../application/use-cases/view-minimum-order-limits.use-case';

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
 * The highest minimum order a seller may set, for admins (Settings > Delivery). A seller's saved
 * minimum above a lowered limit stays until the seller changes it. Thin adapters: each use case does
 * its work behind its gate.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin/minimum-order-limit')
export class MinimumOrderLimitsController {
  readonly #logger = new Logger('MinimumOrderLimitsController');

  constructor(
    private readonly view: ViewMinimumOrderLimits,
    private readonly history: ViewMinimumOrderLimitHistory,
    private readonly change: ChangeMinimumOrderLimit,
    private readonly cancel: CancelMinimumOrderLimit,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The highest minimum order a seller may set (admin)',
    description:
      'Needs sellers.seller.view. For each: the amount in force, the lowest and highest amount the ' +
      'platform allows, and the change that waits for its start.',
  })
  @ApiOkResponse({ type: LimitsDto })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  async read(@Call() context: CallContext) {
    const result = await this.view.execute(context);
    return limitsBody(
      limitAnswerOf(this.#logger, 'sellers.view-minimum-order-limits-route', context, result),
    );
  }

  @Get('history')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The changes of the highest minimum order (admin)',
    description: 'Needs sellers.seller.view. The latest 100, newest first, with who, when and why.',
  })
  @ApiOkResponse({ type: LimitHistoryDto })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  async changes(@Call() context: CallContext) {
    const result = await this.history.execute(context);
    return limitHistoryBody(
      limitAnswerOf(
        this.#logger,
        'sellers.view-minimum-order-limit-history-route',
        context,
        result,
      ),
    );
  }

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Change the highest minimum order (admin)',
    description:
      'Needs sellers.minimum-order-limit.manage (protected), a reason and a fresh two-step code given for ' +
      '`<setting>:<amount>:<followsId or file>` (action sellers.minimum-order-limit.change). A change in the ' +
      'direction named by `waits` starts 72 hours later, any other at once. Audited.',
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
      limitAnswerOf(this.#logger, 'sellers.change-minimum-order-limit-route', context, result),
    );
  }

  @Post(':changeId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Cancel a change of the highest minimum order (admin)',
    description:
      'Needs sellers.minimum-order-limit.manage (protected), a reason and a fresh two-step code given for the id of ' +
      'the change (action sellers.minimum-order-limit.cancel). Until a minute before its start. Audited.',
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
      limitAnswerOf(this.#logger, 'sellers.cancel-minimum-order-limit-route', context, result),
    );
  }
}
