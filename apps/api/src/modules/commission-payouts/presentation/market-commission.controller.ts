import { Body, Controller, Get, Header, HttpCode, Logger, Param, Post, Req } from '@nestjs/common';
import type { HttpException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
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
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CancelMarketCommission } from '../application/use-cases/cancel-market-commission.use-case';
import { PreviewMarketCommission } from '../application/use-cases/preview-market-commission.use-case';
import { ScheduleMarketCommission } from '../application/use-cases/schedule-market-commission.use-case';
import { ViewMarketCommission } from '../application/use-cases/view-market-commission.use-case';
import { closedBody, refusal } from './http-answers';
import {
  CancelMarketCommissionRequest,
  MarketCommissionBody,
  marketCommissionBody,
  MarketCommissionChangeRequest,
  MarketCommissionPreviewBody,
  marketCommissionPreviewBody,
  MarketCommissionRefBody,
  ScheduleMarketCommissionRequest,
} from './market-commission.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const CODE_DENIED = {
  ...ERROR,
  description:
    'access.denied, request.csrf or second-factor.required (details.actionKey, details.subject)',
};
const CONFLICT = {
  ...ERROR,
  description:
    'commission-payouts.version-conflict (it changed since), ' +
    'commission-payouts.market-commission-pending (a change waits already) or ' +
    'commission-payouts.seller-changes-pending (waiting changes of single sellers were given a shorter ' +
    'wait than they would need after this one: details.sellers names the first, details.total counts them)',
};
const UNAVAILABLE = {
  ...ERROR,
  description: 'commission-payouts.rate-unavailable or commission-payouts.unavailable',
};
const CHANGE = ['setting', 'value', 'startsOn', 'followsId'];

/**
 * The Market's commission, for admins (ADR-0077; Settings > Commission and payouts). Thin adapters: each
 * use case does its work behind its gate, and spends the two-step code itself.
 */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin/market-commission')
export class AdminMarketCommissionController {
  readonly #logger = new Logger('AdminMarketCommissionController');

  constructor(
    private readonly view: ViewMarketCommission,
    private readonly previewChange: PreviewMarketCommission,
    private readonly scheduleChange: ScheduleMarketCommission,
    private readonly cancelChange: CancelMarketCommission,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "The Market's commission, its changes and the safety limits (admin)",
    description:
      'Needs commission-payouts.market-commission.view; refused in an acting-as session. A value that ' +
      'was never changed here is the one of the Market file.',
  })
  @ApiOkResponse({ type: MarketCommissionBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(@Call() context: CallContext): Promise<MarketCommissionBody> {
    return marketCommissionBody(
      await this.#answer('view-market-commission-route', context, null, () =>
        this.view.execute(context, {}),
      ),
    );
  }

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "What a change of the Market's commission would do (admin)",
    description:
      'Needs commission-payouts.market-commission.manage (protected); refused in an acting-as session. ' +
      'Stores nothing. Answers the first day the change may start on, what it does to the sales of ' +
      'the last 30 days, and the `subject` its two-step code is asked for.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: MarketCommissionChangeRequest })
  @ApiOkResponse({ type: MarketCommissionPreviewBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async preview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<MarketCommissionPreviewBody> {
    return marketCommissionPreviewBody(
      await this.#answer(
        'preview-market-commission-route',
        context,
        closedBody(request, body, CHANGE),
        () => this.previewChange.execute(context, body),
      ),
    );
  }

  @Post('versions')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Schedule a change of the Market's commission (admin)",
    description:
      'Needs commission-payouts.market-commission.manage (protected), a reason and a fresh two-step code ' +
      "given for the preview's `subject` (action commission-payouts.market-commission.schedule); " +
      'refused in an acting-as session. What is worse for sellers starts 30 days later at the ' +
      'earliest and they are told; what is better 72 hours later; anything else at once. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ScheduleMarketCommissionRequest })
  @ApiCreatedResponse({ type: MarketCommissionRefBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  schedule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<MarketCommissionRefBody> {
    return this.#answer(
      'schedule-market-commission-route',
      context,
      closedBody(request, body, [...CHANGE, 'reason']),
      () => this.scheduleChange.execute(context, body),
    );
  }

  @Post('versions/:versionId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Cancel a change of the Market's commission before its start (admin)",
    description:
      'Needs commission-payouts.market-commission.manage (protected), a reason and a fresh two-step code ' +
      "given for the change's id (action commission-payouts.market-commission.cancel); refused in an " +
      'acting-as session. Sellers who were told of the change are told again. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'versionId', format: 'uuid' })
  @ApiBody({ type: CancelMarketCommissionRequest })
  @ApiOkResponse({ type: MarketCommissionRefBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'commission-payouts.market-commission-not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'commission-payouts.version-conflict or commission-payouts.market-commission-started',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  cancel(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('versionId') versionId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<MarketCommissionRefBody> {
    return this.#answer(
      'cancel-market-commission-route',
      context,
      closedBody(request, body, ['reason']),
      () => this.cancelChange.execute(context, { ...body, versionId }),
    );
  }

  /** One log line per call: the outcome code, never a value or a reason. */
  async #answer<T, E extends { readonly code: string }>(
    route: string,
    context: CallContext,
    unusable: HttpException | null,
    run: () => Promise<Result<T, E>>,
  ): Promise<T> {
    if (unusable !== null) throw unusable;
    const result = await run();
    this.#logger.log({
      msg: `commission-payouts.${route}`,
      outcome: result.ok ? 'done' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
