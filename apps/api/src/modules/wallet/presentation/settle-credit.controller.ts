import { Body, Controller, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { SettleCredit } from '../application/use-cases/settle-credit.use-case';
import { closedBody, refusal } from './http-answers';
import {
  CreditSettlementBody,
  creditSettlementBody,
  SettleCreditRequest,
} from './settle-credit.dto';

const ERROR = { type: Object };

/** Settling a customer's store credit before their account is deleted. A thin adapter. */
@ApiTags('wallet')
@RoutePopulation('admin')
@ReadsSession()
@Controller('wallet/admin/customers')
export class AdminSettleCreditController {
  readonly #logger = new Logger('AdminSettleCreditController');

  constructor(private readonly settle: SettleCredit) {}

  @Post(':customerAccountId/settlements')
  @HttpCode(201)
  @RequiresStepUp('wallet.credit.settle')
  @ApiOperation({
    summary: 'Settle all the store credit a customer has left (admin)',
    description:
      'Needs wallet.credit.settle (protected) and a fresh two-step proof for ' +
      '`wallet.credit.settle`. For a customer who agreed to it so that their account can be ' +
      'deleted. The whole balance goes, for good: promotional credit is given up; credit from ' +
      'refunds is recorded as paid back outside the wallet or given up. No payment is made here. ' +
      'The amounts must be what the wallet holds now, else wallet.balance-changed. The same ' +
      'idempotencyKey with the same request answers the first result again. Refused in an ' +
      'acting-as session. Audited.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiParam({ name: 'customerAccountId', format: 'uuid' })
  @ApiBody({ type: SettleCreditRequest })
  @ApiCreatedResponse({ type: CreditSettlementBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required (details.actionKey: ' +
      'wallet.credit.settle) or second-factor.enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'wallet.disabled or wallet.customer-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'wallet.balance-changed, wallet.credit-held, wallet.account-not-active or ' +
      'idempotency.key-reused',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'wallet.unavailable or access.unavailable',
  })
  async settleCredit(
    @Call() context: CallContext,
    @Param('customerAccountId') customerAccountId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'promo',
      'refund',
      'currency',
      'refundOutcome',
      'paymentReference',
      'ticketRef',
      'customerAgreed',
      'idempotencyKey',
    ]);
    if (invalid !== null) throw invalid;
    const body = requestBody as Record<string, unknown>;
    const result = await this.settle.execute(context, {
      customerAccountId,
      promo: body.promo,
      refund: body.refund,
      currency: body.currency,
      refundOutcome: body.refundOutcome,
      paymentReference: body.paymentReference,
      ticketRef: body.ticketRef,
      customerAgreed: body.customerAgreed,
      idempotencyKey: body.idempotencyKey,
    });
    this.#logger.log({
      msg: 'wallet.settle-credit-route',
      outcome: result.ok ? 'settled' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return creditSettlementBody(result.value);
  }
}
