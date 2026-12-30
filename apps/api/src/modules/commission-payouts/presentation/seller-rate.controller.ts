import { Body, Controller, Get, Header, HttpCode, Logger, Param, Post, Req } from '@nestjs/common';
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
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CancelSellerRate } from '../application/use-cases/cancel-seller-rate.use-case';
import { PreviewSellerRate } from '../application/use-cases/preview-seller-rate.use-case';
import { ScheduleSellerRate } from '../application/use-cases/schedule-seller-rate.use-case';
import { ViewCommissionRate } from '../application/use-cases/view-commission-rate.use-case';
import { answered, closedBody } from './http-answers';
import {
  CancelSellerSettingRequest,
  ScheduleSellerRateRequest,
  SellerRateBody,
  sellerRateBody,
  SellerRateChangeRequest,
  SellerSettingPreviewBody,
  sellerSettingPreviewBody,
  SellerSettingRefBody,
  SellerSettingScheduledBody,
  sellerSettingScheduledBody,
} from './seller-setting.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const CODE_DENIED = {
  ...ERROR,
  description:
    'access.denied, request.csrf, second-factor.enrolment-required, or second-factor.required ' +
    '(details.actionKey and details.subject)',
};
const NOT_FOUND = { ...ERROR, description: 'commission-payouts.seller-not-found' };
const CONFLICT = {
  ...ERROR,
  description:
    'commission-payouts.version-conflict, commission-payouts.seller-setting-pending or ' +
    'commission-payouts.market-change-pending',
};
const UNAVAILABLE = {
  ...ERROR,
  description: 'commission-payouts.rate-unavailable or commission-payouts.unavailable',
};
const CHANGE = ['number', 'startsOn', 'followsId'];
const SELLER = { name: 'sellerId', format: 'uuid' };

/**
 * One seller's own commission rate, for admins (COM-02, ADR-0077): the general rate with the seller's
 * own over it, each with its start. Thin adapters: each use case does its work behind its gate, and
 * spends the two-step code itself.
 */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin/sellers/:sellerId/commission-rate')
export class AdminSellerRateController {
  readonly #logger = new Logger('AdminSellerRateController');

  constructor(
    private readonly view: ViewCommissionRate,
    private readonly previewChange: PreviewSellerRate,
    private readonly scheduleChange: ScheduleSellerRate,
    private readonly cancelChange: CancelSellerRate,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "A seller's commission rate and its changes (admin)",
    description:
      "Needs commission-payouts.settlement.view; refused in an acting-as session. The seller's own rate " +
      'and the general one, what is planned for either, and the latest decisions.',
  })
  @ApiParam(SELLER)
  @ApiOkResponse({ type: SellerRateBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async get(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
  ): Promise<SellerRateBody> {
    return sellerRateBody(
      await answered(this.#logger, 'view-commission-rate-route', context, null, () =>
        this.view.execute(context, { sellerId }),
      ),
    );
  }

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'What another commission rate for a seller would do (admin)',
    description:
      'Needs commission-payouts.commission-rate.edit (protected); refused in an acting-as session. Stores ' +
      'nothing. Answers the first day the change may start on and the `subject` its two-step code is ' +
      'asked for.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiBody({ type: SellerRateChangeRequest })
  @ApiOkResponse({ type: SellerSettingPreviewBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async preview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('sellerId') sellerId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<SellerSettingPreviewBody> {
    return sellerSettingPreviewBody(
      await answered(
        this.#logger,
        'preview-seller-rate-route',
        context,
        closedBody(request, body, CHANGE),
        () => this.previewChange.execute(context, { ...body, sellerId }),
      ),
    );
  }

  @Post('versions')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Schedule a seller's own commission rate, or its end (admin)",
    description:
      'Needs commission-payouts.commission-rate.edit (protected), a reason and a fresh two-step code given ' +
      "for the preview's `subject` (action commission-payouts.commission-rate.edit); refused in an " +
      'acting-as session. A higher rate starts 30 days later at the earliest and the seller is told; a ' +
      'lower one 72 hours later, and one that changes nothing the seller pays may start at once. Back to ' +
      'the general rate is a change like any other. For orders placed ' +
      'from the start on. Opens a review in System requests. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiBody({ type: ScheduleSellerRateRequest })
  @ApiCreatedResponse({ type: SellerSettingScheduledBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async schedule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('sellerId') sellerId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<SellerSettingScheduledBody> {
    return sellerSettingScheduledBody(
      await answered(
        this.#logger,
        'schedule-seller-rate-route',
        context,
        closedBody(request, body, [...CHANGE, 'reason']),
        () => this.scheduleChange.execute(context, { ...body, sellerId }),
      ),
    );
  }

  @Post('versions/:versionId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Cancel a change of a seller's commission rate before its start (admin)",
    description:
      'Needs commission-payouts.commission-rate.edit (protected), a reason and a fresh two-step code given ' +
      "for `cancel:` and the change's id (action commission-payouts.commission-rate.edit); refused in an " +
      'acting-as session. A seller who was told of the change is told again. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiParam({ name: 'versionId', format: 'uuid' })
  @ApiBody({ type: CancelSellerSettingRequest })
  @ApiOkResponse({ type: SellerSettingRefBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiNotFoundResponse({
    ...ERROR,
    description:
      'commission-payouts.seller-not-found or commission-payouts.seller-setting-not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'commission-payouts.version-conflict, commission-payouts.seller-setting-started or ' +
      'commission-payouts.market-change-pending (the seller would meet a planned change of the general ' +
      'value with less than 30 days of notice)',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  cancel(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('sellerId') sellerId: string,
    @Param('versionId') versionId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<SellerSettingRefBody> {
    return answered(
      this.#logger,
      'cancel-seller-rate-route',
      context,
      closedBody(request, body, ['reason']),
      () => this.cancelChange.execute(context, { ...body, sellerId, versionId }),
    );
  }
}
