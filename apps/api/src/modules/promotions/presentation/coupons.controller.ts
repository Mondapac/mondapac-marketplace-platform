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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientOriginOf } from '../../../platform/rate-limit/client-origin';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CancelCoupon } from '../application/use-cases/cancel-coupon.use-case';
import { GrantCoupon } from '../application/use-cases/grant-coupon.use-case';
import { ListCustomerCoupons } from '../application/use-cases/list-customer-coupons.use-case';
import { ListMyCoupons } from '../application/use-cases/list-my-coupons.use-case';
import { SaveCode } from '../application/use-cases/save-code.use-case';
import {
  CouponBody,
  couponBody,
  CustomerCouponsBody,
  customerCouponsBody,
  GrantCouponRequest,
  MyCouponsBody,
  myCouponsBody,
  SaveCodeBody,
  saveCodeBody,
  SaveCodeRequest,
} from './coupons.dto';
import { GiftCouponAnswerBody, giftAnswerBody } from './admin-gift-coupons.dto';
import { closedBody, closedQuery, limitOf, refusal } from './http-answers';

const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const UNAVAILABLE = { ...ERROR, description: 'promotions.unavailable' };
const CSRF = { name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' };
const GRANT_FIELDS = [
  'customerAccountId',
  'maxUses',
  'amountMinor',
  'endsAt',
  'note',
  'issueKey',
] as const;

/** Logs codes only, then returns the value or throws the HTTP form of the refusal. */
function settle<T>(
  logger: Logger,
  msg: string,
  context: CallContext,
  result: Result<T, { readonly code: string } & Record<string, unknown>>,
  outcome: string,
): T {
  logger.log({
    msg,
    outcome: result.ok ? outcome : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (!result.ok) throw refusal(result.error, context, logger);
  return result.value;
}

/**
 * Personal coupons for admins (marketing phase 1, PR 1.2): give one, take it back, read a
 * customer's. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin')
export class AdminCouponsController {
  readonly #logger = new Logger('AdminCouponsController');

  constructor(
    private readonly grant: GrantCoupon,
    private readonly cancel: CancelCoupon,
    private readonly listOfCustomer: ListCustomerCoupons,
  ) {}

  @Post('promotions/:id/coupons')
  @ApiOperation({
    summary: 'Give one customer a personal coupon of a batch-code promotion (admin manager)',
    description:
      'Needs promotions.promotion.manage; refused in an acting-as session. The promotion says what ' +
      'the coupon takes off; it must be live, and not for a customer group. Platform money before ' +
      "the Market's tax ruling is promotions.tax-ruling-pending: only a promotion in test mode can " +
      'give one, and that coupon is good for test orders only, for ever. Within what one customer ' +
      'and one admin a month may be given (the Market says how much; every use counts at its full ' +
      'value) the coupon is given at once: status GIVEN. Above either one the answer is PENDING, ' +
      'with no coupon, until a second admin decides, and a note is required. The coupon never takes ' +
      'off more than that value, however the promotion is edited later. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: GrantCouponRequest })
  @ApiCreatedResponse({ type: GiftCouponAnswerBody })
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
      'promotions.own-account, promotions.invalid-state or promotions.tax-ruling-pending',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async grantCoupon(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody, GRANT_FIELDS);
    if (malformed !== null) throw malformed;
    const result = await this.grant.execute(context, {
      ...(requestBody as Record<string, unknown>),
      promotionId: id,
    });
    return giftAnswerBody(
      settle(
        this.#logger,
        'promotions.grant-coupon-route',
        context,
        result,
        result.ok && result.value.coupon === null ? 'waiting' : 'granted',
      ),
    );
  }

  @Post('coupons/:id/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take a personal coupon back (admin manager)',
    description:
      'Needs promotions.promotion.manage; refused in an acting-as session. An order that holds the ' +
      'coupon keeps its discount; no order can take it any more. Again is the same answer. A coupon ' +
      'that is used up is promotions.invalid-state. Works while promotions are off. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: CouponBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.invalid-state' })
  async cancelCoupon(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody);
    if (malformed !== null) throw malformed;
    const result = await this.cancel.execute(context, { couponId: id });
    return couponBody(
      settle(this.#logger, 'promotions.cancel-coupon-route', context, result, 'cancelled'),
    );
  }

  @Get('customers/:customerAccountId/coupons')
  @ApiOperation({
    summary: 'The personal coupons of one customer (admin viewer)',
    description:
      'Needs promotions.promotion.view and customers.customers.view. Newest first, a page at a ' +
      'time (pass next as after). Works while promotions are off.',
  })
  @ApiParam({ name: 'customerAccountId', format: 'uuid' })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 100; default 50.' })
  @ApiQuery({ name: 'after', required: false, description: 'next of the previous page.' })
  @ApiOkResponse({ type: CustomerCouponsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async customerCoupons(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('customerAccountId') customerAccountId: string,
    @Query() query: Record<string, unknown>,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const unknown = closedQuery(query, ['limit', 'after']);
    if (unknown !== null) throw unknown;
    const result = await this.listOfCustomer.execute(context, {
      customerAccountId,
      limit: limitOf(query.limit),
      after: query.after,
    });
    return customerCouponsBody(
      settle(this.#logger, 'promotions.list-customer-coupons-route', context, result, 'read'),
    );
  }
}

/** The signed-in customer's coupons. The account comes from the session, never from the request. */
@ApiTags('promotions')
@RoutePopulation('customer')
@ReadsSession()
@Controller('promotions/coupons')
export class CustomerCouponsController {
  readonly #logger = new Logger('CustomerCouponsController');

  constructor(
    private readonly listMine: ListMyCoupons,
    private readonly save: SaveCode,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: "Add a code to the customer's account",
    description:
      'Adding takes no use of the code and is answered with the item of the list. A public code ' +
      'stays good for everybody, and so does a generated one for several orders; a single-use one is ' +
      "this account's from now on. Adding a code again answers the same item. A code that was not " +
      'added is 200 with `refusal`. Shares the limit on trying codes with the cart and Pay.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SaveCodeRequest })
  @ApiOkResponse({ type: SaveCodeBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled (Retry-After)' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async add(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody, ['code']);
    if (malformed !== null) throw malformed;
    const result = await this.save.execute(context, {
      code: (requestBody as Record<string, unknown>).code,
      clientOrigin: clientOriginOf(clientAddressFrom(request)),
    });
    if (!result.ok && result.error.code === 'request.throttled') {
      response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
    }
    return saveCodeBody(
      settle(
        this.#logger,
        'promotions.save-code-route',
        context,
        result,
        result.ok && result.value.refusal !== null ? 'refused' : 'added',
      ),
    );
  }

  @Get('mine')
  @ApiOperation({
    summary: "The customer's own coupons and added codes, newest first",
    description:
      'At most the 200 newest. An empty list while promotions are off. A ready one whose ' +
      'promotion cannot be used now is left out until it can. `firstOrder` is the first-order ' +
      'discount while this customer would really get it; it needs no code. To use a coupon, send its `use` as the ' +
      '`code` of the cart: one code per order, so it takes the place of a typed code.',
  })
  @ApiOkResponse({ type: MyCouponsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async mine(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.listMine.execute(context, {});
    return myCouponsBody(
      settle(this.#logger, 'promotions.list-my-coupons-route', context, result, 'read'),
    );
  }
}
