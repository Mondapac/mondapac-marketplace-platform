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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { SellerAcceptOrder } from '../application/use-cases/seller-accept-order.use-case';
import { SellerRejectOrder } from '../application/use-cases/seller-reject-order.use-case';
import { SellerViewCounterOrders } from '../application/use-cases/seller-view-counter-orders.use-case';
import { CounterAnswerBody, CounterOrdersBody, counterOrdersBody } from './counter-orders.dto';
import { closedBody, refusal } from './http-answers';
import { REJECT_BODY_KEYS, RejectRequestBody } from './refunds.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

/**
 * The seller panel's Counter screen (panel sound, phase 3): the shop's orders that wait for an
 * answer, on a tablet in front of its customers. Accepting and rejecting are the use cases of the
 * order page with their own keys; only the answers differ, because those of the order page carry
 * the customer and the amounts. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('ordering')
@RoutePopulation('seller')
@ReadsSession()
@Controller('ordering/seller/orders/counter')
export class SellerCounterOrdersController {
  readonly #logger = new Logger('SellerCounterOrdersController');

  constructor(
    private readonly counterOrders: SellerViewCounterOrders,
    private readonly accept: SellerAcceptOrder,
    private readonly reject: SellerRejectOrder,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The shop's paid orders that wait for an answer, for the Counter screen",
    description:
      'Needs ordering.seller-order.view. The nearest deadline first, at most 50. Never the ' +
      'customer, an address, a note, an amount or a pickup code: the screen stands in front of ' +
      "the shop's customers. The admin setting order-alerts-counter-screen closes it (409 " +
      'ordering.counter-screen-off).',
  })
  @ApiOkResponse({ type: CounterOrdersBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiConflictResponse({ ...ERROR, description: 'ordering.counter-screen-off' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async orders(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CounterOrdersBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.counterOrders.execute(context, {});
    this.log(
      'ordering.seller-view-counter-orders-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return counterOrdersBody(result.value);
  }

  @Post(':sellerOrderId/accept')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Accept a paid order from the Counter screen',
    description:
      'The same step, key (ordering.seller-order.mark-ready) and refusals as POST ' +
      'ordering/seller/orders/{sellerOrderId}/accept, but the answer carries nothing of the ' +
      'order. The body is an empty JSON object. Idempotent.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ schema: { type: 'object', additionalProperties: false } })
  @ApiOkResponse({ type: CounterAnswerBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.seller-order-refunded (the order was cancelled) or ordering.fulfilment-conflict',
  })
  async acceptOrder(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<CounterAnswerBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body);
    if (invalid !== null) throw invalid;
    const result = await this.accept.execute(context, { sellerOrderId });
    this.log(
      'ordering.seller-counter-accept-route',
      context,
      result.ok ? 'accepted' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { sellerOrderId: result.value.sellerOrderId, answer: 'accepted' };
  }

  @Post(':sellerOrderId/reject')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reject a paid order from the Counter screen, and refund it in full',
    description:
      'The same step, protected key (ordering.seller-order.mark-unavailable), body and refusals ' +
      'as POST ordering/seller/orders/{sellerOrderId}/reject, but the answer carries no amount.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ type: RejectRequestBody })
  @ApiOkResponse({ type: CounterAnswerBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields: reason)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.seller-order-accepted, ordering.cancel-too-late, ordering.seller-order-cancelled, ' +
      'ordering.refund-disabled, ordering.refund-not-allowed, ordering.refund-in-progress or ' +
      'conflict.retry',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'ordering.refund-tax-unknown or ordering.refund-rejected',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'ordering.refund-tax-unavailable or access.unavailable',
  })
  async rejectOrder(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<CounterAnswerBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, REJECT_BODY_KEYS);
    if (invalid !== null) throw invalid;
    const { reason } = body as { reason?: unknown };
    const result = await this.reject.execute(context, { sellerOrderId, reason });
    this.log(
      'ordering.seller-counter-reject-route',
      context,
      result.ok ? 'rejected' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { sellerOrderId: result.value.sellerOrderId, answer: 'rejected' };
  }

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
