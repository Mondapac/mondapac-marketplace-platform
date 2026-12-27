import { Body, Controller, Get, HttpCode, Logger, Put, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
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
import { AdminSetPaymentWindow } from '../application/use-cases/admin-set-payment-window.use-case';
import { AdminViewPaymentWindow } from '../application/use-cases/admin-view-payment-window.use-case';
import { closedBody, refusal } from './http-answers';
import {
  PAYMENT_WINDOW_BODY_KEYS,
  PaymentWindowBody,
  paymentWindowBody,
  PaymentWindowRequestBody,
} from './payment-window.dto';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };

/**
 * How long the Market's new orders wait for their card payment. The controller authenticates only;
 * the use cases need `ordering.payment-window.view` or `ordering.payment-window.manage`. Every
 * response is `Cache-Control: no-store`.
 */
@ApiTags('ordering')
@RoutePopulation('admin')
@ReadsSession()
@Controller('ordering/admin/payment-window')
export class AdminPaymentWindowController {
  readonly #logger = new Logger('AdminPaymentWindowController');

  constructor(
    private readonly view: AdminViewPaymentWindow,
    private readonly set: AdminSetPaymentWindow,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The payment time limit of card orders (admin)',
    description: 'Needs ordering.payment-window.view. Never changed: 30 minutes, version 0.',
  })
  @ApiOkResponse({ type: PaymentWindowBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PaymentWindowBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    this.log('view', context, result.ok ? 'ok' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return paymentWindowBody(result.value);
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set the payment time limit of card orders (admin)',
    description:
      'Needs ordering.payment-window.manage (protected) and the two-step code ' +
      'ordering.payment-window.change for the subject "<minutes>:<expectedVersion>". In force at ' +
      'once for orders placed from then on: an order keeps the limit it was placed with. Audited ' +
      'with the minutes before and after. The minutes it has change nothing. 409 conflict.retry ' +
      'when another admin changed it first.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: PaymentWindowRequestBody })
  @ApiOkResponse({ type: PaymentWindowBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
      'second-factor.enrolment-required',
  })
  @ApiConflictResponse({ ...ERROR, description: 'conflict.retry' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<PaymentWindowBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, PAYMENT_WINDOW_BODY_KEYS);
    if (invalid !== null) throw invalid;
    const { minutes, reason, expectedVersion } = body as Record<string, unknown>;
    const result = await this.set.execute(context, { minutes, reason, expectedVersion });
    this.log('set', context, result.ok ? 'saved' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return paymentWindowBody(result.value);
  }

  private log(action: 'view' | 'set', context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: `ordering.admin-${action}-payment-window-route`,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
