import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  type HttpException,
} from '@nestjs/common';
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
import { CancelSellerSetting } from '../application/use-cases/cancel-seller-setting.use-case';
import { PreviewSellerSetting } from '../application/use-cases/preview-seller-setting.use-case';
import { ScheduleSellerSetting } from '../application/use-cases/schedule-seller-setting.use-case';
import { ViewSellerPayoutTerms } from '../application/use-cases/view-seller-payout-terms.use-case';
import { closedBody, refusal } from './http-answers';
import {
  CancelSellerSettingRequest,
  ScheduleSellerSettingRequest,
  SellerPayoutTermsBody,
  sellerPayoutTermsBody,
  SellerSettingChangeRequest,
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
  description: 'commission-payouts.terms-unavailable or commission-payouts.unavailable',
};
const CHANGE = ['setting', 'number', 'startsOn', 'followsId'];
const SELLER = { name: 'sellerId', format: 'uuid' };

/**
 * One seller's own payout terms, for admins (ADR-0077): the Market's values with the seller's own over them,
 * each with its start. Thin adapters: each use case does its work behind its gate, and spends the two-step
 * code itself.
 */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin/sellers/:sellerId/payout-terms')
export class AdminPayoutTermsController {
  readonly #logger = new Logger('AdminPayoutTermsController');

  constructor(
    private readonly view: ViewSellerPayoutTerms,
    private readonly previewChange: PreviewSellerSetting,
    private readonly scheduleChange: ScheduleSellerSetting,
    private readonly cancelChange: CancelSellerSetting,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "A seller's payout terms and their changes (admin)",
    description:
      "Needs commission-payouts.payout-terms.view; refused in an acting-as session. The seller's own " +
      "values and the Market's, what is planned for either, and the latest decisions.",
  })
  @ApiParam(SELLER)
  @ApiOkResponse({ type: SellerPayoutTermsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async get(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
  ): Promise<SellerPayoutTermsBody> {
    return sellerPayoutTermsBody(
      await this.#answer('view-seller-payout-terms-route', context, null, () =>
        this.view.execute(context, { sellerId }),
      ),
    );
  }

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "What a change of a seller's payout terms would do (admin)",
    description:
      'Needs commission-payouts.payout-terms.edit (protected); refused in an acting-as session. Stores ' +
      'nothing. Answers the first day the change may start on and the `subject` its two-step code is ' +
      'asked for.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiBody({ type: SellerSettingChangeRequest })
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
      await this.#answer(
        'preview-seller-setting-route',
        context,
        closedBody(request, body, CHANGE),
        () => this.previewChange.execute(context, { ...body, sellerId }),
      ),
    );
  }

  @Post('versions')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Schedule a change of a seller's payout terms (admin)",
    description:
      'Needs commission-payouts.payout-terms.edit (protected), a reason and a fresh two-step code given ' +
      "for the preview's `subject` (action commission-payouts.payout-terms.edit); refused in an " +
      'acting-as session. What is worse for the seller starts 30 days later at the earliest and the ' +
      'seller is told; what is better 72 hours later; anything else at once. Opens a review in System ' +
      'requests. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiBody({ type: ScheduleSellerSettingRequest })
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
      await this.#answer(
        'schedule-seller-setting-route',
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
    summary: "Cancel a change of a seller's payout terms before its start (admin)",
    description:
      'Needs commission-payouts.payout-terms.edit (protected), a reason and a fresh two-step code given ' +
      "for `cancel:` and the change's id (action commission-payouts.payout-terms.edit); refused in an " +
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
    description: 'commission-payouts.version-conflict or commission-payouts.seller-setting-started',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  cancel(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('sellerId') sellerId: string,
    @Param('versionId') versionId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<SellerSettingRefBody> {
    return this.#answer(
      'cancel-seller-setting-route',
      context,
      closedBody(request, body, ['reason']),
      () => this.cancelChange.execute(context, { ...body, sellerId, versionId }),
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
