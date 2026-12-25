import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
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
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ApproveApologyCoupon } from '../application/use-cases/approve-apology-coupon.use-case';
import { DeclineApologyCoupon } from '../application/use-cases/decline-apology-coupon.use-case';
import { GiveApologyCoupon } from '../application/use-cases/give-apology-coupon.use-case';
import { ListPendingApologyCoupons } from '../application/use-cases/list-pending-apology-coupons.use-case';
import { ViewApologyCouponOptions } from '../application/use-cases/view-apology-coupon-options.use-case';
import { ViewCouponOptions } from '../application/use-cases/view-coupon-options.use-case';
import {
  ApologyCouponAnswerBody,
  ApologyCouponBody,
  apologyAnswerBody,
  decidedApologyBody,
  ApologyCouponOptionsBody,
  apologyOptionsBody,
  CouponOptionsBody,
  couponOptionsBody,
  DeclineApologyCouponRequest,
  GiveApologyCouponRequest,
  PendingApologyCouponsBody,
  pendingApologiesBody,
} from './admin-apology-coupons.dto';
import { closedBody, refusal } from './http-answers';

const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied' };
const DISABLED = { ...ERROR, description: 'promotions.disabled' };
const UNAVAILABLE = { ...ERROR, description: 'promotions.unavailable' };
const CSRF = { name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' };
const GIVE_FIELDS = [
  'customerAccountId',
  'orderId',
  'promotionId',
  'amountMinor',
  'reason',
  'note',
  'endsAt',
  'issueKey',
] as const;

/**
 * Apology coupons (marketing phase 1, PR 1.4), and what the two forms that give a coupon offer.
 * Every answer is `Cache-Control: no-store`, and a log line holds codes only, never a note.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin')
export class AdminApologyCouponsController {
  readonly #logger = new Logger('AdminApologyCouponsController');

  constructor(
    private readonly couponOptions: ViewCouponOptions,
    private readonly apologyOptions: ViewApologyCouponOptions,
    private readonly give: GiveApologyCoupon,
    private readonly pending: ListPendingApologyCoupons,
    private readonly approve: ApproveApologyCoupon,
    private readonly decline: DeclineApologyCoupon,
  ) {}

  @Get('coupon-options')
  @ApiOperation({
    summary: 'The running promotions a coupon can be given from (admin manager)',
    description: 'Needs promotions.promotion.manage.',
  })
  @ApiOkResponse({ type: CouponOptionsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async options(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.couponOptions.execute(context, {});
    return couponOptionsBody(this.settle('promotions.coupon-options-route', context, result));
  }

  @Get('apology-coupons/options')
  @ApiOperation({
    summary: "What the apology form offers, with the caller's own limits (admin)",
    description:
      'Needs promotions.apology-coupon.give. Platform promotions with a fixed amount only. A ' +
      'Market without apology limits is promotions.unavailable.',
  })
  @ApiOkResponse({ type: ApologyCouponOptionsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async optionsOfApology(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.apologyOptions.execute(context, {});
    return apologyOptionsBody(this.settle('promotions.apology-options-route', context, result));
  }

  @Get('apology-coupons/pending')
  @ApiOperation({
    summary: 'The apology coupons that wait for a second admin',
    description:
      'Needs promotions.apology-coupon.approve. The longest wait first. ' +
      'Whose each one is only with customers.customers.view.',
  })
  @ApiOkResponse({ type: PendingApologyCouponsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async waiting(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.pending.execute(context, {});
    return pendingApologiesBody(this.settle('promotions.apology-pending-route', context, result));
  }

  @Post('apology-coupons')
  @ApiOperation({
    summary: 'Give the customer of a paid order an apology coupon (admin)',
    description:
      'Needs promotions.apology-coupon.give and ordering.order.view; refused in an acting-as ' +
      'session. Within what one order and one admin a month may be given (the Market says how ' +
      'much) the coupon is given at once: status GIVEN. Above either one the answer is PENDING, ' +
      'with no coupon, until a second admin decides. Never to the own customer account of the ' +
      'admin (promotions.own-account). Platform money before the tax ruling of the Market is ' +
      'promotions.tax-ruling-pending. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: GiveApologyCouponRequest })
  @ApiCreatedResponse({ type: ApologyCouponAnswerBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description:
      'validation.failed (details.fields): orderId not-found is also the order of another ' +
      'customer, and not-paid an order whose payment was not taken',
  })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'promotions.own-account, promotions.invalid-state or promotions.tax-ruling-pending',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async giveCoupon(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody, GIVE_FIELDS);
    if (malformed !== null) throw malformed;
    const result = await this.give.execute(context, requestBody as Record<string, unknown>);
    return apologyAnswerBody(this.settle('promotions.give-apology-route', context, result));
  }

  @Post('apology-coupons/:id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve an apology coupon above a limit (a second admin)',
    description:
      'Needs promotions.apology-coupon.approve and always a fresh two-step code ' +
      '(second-factor.required with details.actionKey otherwise); refused in an acting-as ' +
      'session, to the admin who asked and to the customer themselves. The coupon is given now, ' +
      'with the customer, the promotion and the tax ruling checked again. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: ApologyCouponBody })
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
      'promotions.approver-is-requester, promotions.apology-decided, promotions.own-account, ' +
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
    const result = await this.approve.execute(context, { apologyId: id });
    return decidedApologyBody(this.settle('promotions.approve-apology-route', context, result));
  }

  @Post('apology-coupons/:id/decline')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Decline an apology coupon above a limit (a second admin)',
    description:
      'Needs promotions.apology-coupon.approve; refused in an acting-as session and to the admin ' +
      'who asked. No coupon is given, and its amount no longer counts. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: DeclineApologyCouponRequest })
  @ApiOkResponse({ type: ApologyCouponBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'promotions.approver-is-requester or promotions.apology-decided',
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
      apologyId: id,
    });
    return decidedApologyBody(this.settle('promotions.decline-apology-route', context, result));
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
