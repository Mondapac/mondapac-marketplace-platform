import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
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
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ApproveGiftCoupon } from '../application/use-cases/approve-gift-coupon.use-case';
import { DeclineGiftCoupon } from '../application/use-cases/decline-gift-coupon.use-case';
import { ListPendingGiftCoupons } from '../application/use-cases/list-pending-gift-coupons.use-case';
import { ViewCouponOptions } from '../application/use-cases/view-coupon-options.use-case';
import {
  GiftCouponOptionsBody,
  giftCouponOptionsBody,
  DeclineGiftCouponRequest,
  decidedGiftBody,
  GiftCouponBody,
  PendingGiftCouponsBody,
  pendingGiftsBody,
} from './admin-gift-coupons.dto';
import { closedBody, refusal } from './http-answers';

const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied' };
const DISABLED = { ...ERROR, description: 'promotions.disabled' };
const UNAVAILABLE = { ...ERROR, description: 'promotions.unavailable' };
const CSRF = { name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' };

/**
 * Gift coupons above a limit, which wait for a second admin, and what the form that gives one offers
 * (giving one is `AdminCouponsController`). Every answer is `Cache-Control: no-store`, and a log line
 * holds codes only, never a note.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin')
export class AdminGiftCouponsController {
  readonly #logger = new Logger('AdminGiftCouponsController');

  constructor(
    private readonly couponOptions: ViewCouponOptions,
    private readonly pending: ListPendingGiftCoupons,
    private readonly approve: ApproveGiftCoupon,
    private readonly decline: DeclineGiftCoupon,
  ) {}

  @Get('coupon-options')
  @ApiOperation({
    summary:
      'The running promotions a coupon can be given from, with the caller’s own limits (admin manager)',
    description:
      'Needs promotions.promotion.manage. With the limits of a gift; a promotion ' +
      'that does not bound what one use takes off is left out. A ' +
      'Market without gift limits is promotions.unavailable.',
  })
  @ApiOkResponse({ type: GiftCouponOptionsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async options(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.couponOptions.execute(context, {});
    return giftCouponOptionsBody(this.settle('promotions.coupon-options-route', context, result));
  }

  @Get('gift-coupons/pending')
  @ApiOperation({
    summary: 'The gift coupons that wait for a second admin',
    description:
      'Needs promotions.gift-coupon.approve. The longest wait first. ' +
      'Whose each one is only with customers.customers.view.',
  })
  @ApiOkResponse({ type: PendingGiftCouponsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async waiting(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.pending.execute(context, {});
    return pendingGiftsBody(this.settle('promotions.gift-pending-route', context, result));
  }

  @Post('gift-coupons/:id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve a gift coupon above a limit (a second admin)',
    description:
      'Needs promotions.gift-coupon.approve, customers.customers.view, a Platform Administrator for 72 ' +
      'hours, and always a fresh two-step code for this one coupon (second-factor.required with ' +
      'details.actionKey and details.subject otherwise); refused in an acting-as ' +
      'session, to the admin who asked and to the customer themselves. The coupon is given now, ' +
      'with the customer, the promotion and the tax ruling checked again. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: GiftCouponBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'promotions.approver-is-requester, promotions.approver-not-settled, ' +
      'promotions.requester-not-settled, promotions.gift-coupon-decided, promotions.own-account, ' +
      'promotions.invalid-state or promotions.tax-ruling-pending',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async approveCoupon(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody);
    if (malformed !== null) throw malformed;
    const result = await this.approve.execute(context, { giftId: id });
    return decidedGiftBody(this.settle('promotions.approve-gift-route', context, result));
  }

  @Post('gift-coupons/:id/decline')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Decline a gift coupon above a limit (a second admin)',
    description:
      'Needs promotions.gift-coupon.approve; refused in an acting-as session and to the admin ' +
      'who asked. No coupon is given, and its amount no longer counts. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: DeclineGiftCouponRequest })
  @ApiOkResponse({ type: GiftCouponBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'promotions.approver-is-requester or promotions.gift-coupon-decided',
  })
  async declineCoupon(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody, ['reason']);
    if (malformed !== null) throw malformed;
    const result = await this.decline.execute(context, {
      ...(requestBody as { readonly reason?: unknown }),
      giftId: id,
    });
    return decidedGiftBody(this.settle('promotions.decline-gift-route', context, result));
  }

  /** Logs codes only, then returns the value or throws the HTTP form of the refusal. */
  private settle<T>(
    msg: string,
    context: CallContext,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
  ): T {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'done' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
