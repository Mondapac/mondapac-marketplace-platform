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
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ApproveSettlement } from '../application/use-cases/approve-settlement.use-case';
import { ListWaitingSettlements } from '../application/use-cases/list-waiting-settlements.use-case';
import { RejectSettlement } from '../application/use-cases/reject-settlement.use-case';
import { SettleCredit } from '../application/use-cases/settle-credit.use-case';
import { closedBody, refusal } from './http-answers';
import {
  CreditSettlementBody,
  creditSettlementBody,
  RejectSettlementRequest,
  SettleCreditRequest,
  WaitingSettlementsBody,
  waitingSettlementsBody,
} from './settle-credit.dto';

const ERROR = { type: Object };
const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const SETTLEMENT = {
  name: 'settlementId',
  format: 'uuid',
  description: 'A pending settlement.',
};
const FORBIDDEN =
  'access.denied, request.csrf, second-factor.required (details.actionKey: wallet.credit.settle, ' +
  'details.subject: what the code must be given for) or second-factor.enrolment-required';
const DECISION =
  'Needs wallet.credit.approve (protected) and a fresh two-step proof for ' +
  '`wallet.credit.settle` given for this decision. The admin who asked cannot decide. Refused in ' +
  'an acting-as session. Audited. ';

/**
 * Settling a customer's store credit before their account is deleted, and the decision of a second
 * admin above the caps. A thin adapter.
 */
@ApiTags('wallet')
@RoutePopulation('admin')
@ReadsSession()
@Controller('wallet/admin')
export class AdminSettleCreditController {
  readonly #logger = new Logger('AdminSettleCreditController');

  constructor(
    private readonly settle: SettleCredit,
    private readonly waiting: ListWaitingSettlements,
    private readonly approve: ApproveSettlement,
    private readonly reject: RejectSettlement,
  ) {}

  @Post('customers/:customerAccountId/settlements')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Settle all the store credit a customer has left (admin)',
    description:
      'Needs wallet.credit.settle (protected) and a fresh two-step proof for ' +
      '`wallet.credit.settle`, given for exactly this settlement: the refusal names its subject. For a customer who agreed to it so that their account can be ' +
      'deleted. The whole balance goes, for good: promotional credit is given up; credit from ' +
      'refunds is recorded as paid back outside the wallet or given up. No payment is made here. ' +
      'The amounts must be what the wallet holds now, else wallet.balance-changed. Above the ' +
      'per-issue limit (the credit from refunds) or the daily limit of an admin (all of it) ' +
      'nothing moves yet: the answer is `pending` and a second admin decides. The same ' +
      'idempotencyKey with the same request answers the first result again. Refused in an ' +
      'acting-as session. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'customerAccountId', format: 'uuid' })
  @ApiBody({ type: SettleCreditRequest })
  @ApiCreatedResponse({ type: CreditSettlementBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: FORBIDDEN,
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'wallet.disabled or wallet.customer-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'wallet.balance-changed, wallet.credit-held, wallet.account-not-active, ' +
      'wallet.settlement-pending, wallet.payment-reference-used or idempotency.key-reused',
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
    this.#log('wallet.settle-credit-route', context, result);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return creditSettlementBody(result.value);
  }

  @Get('settlements/waiting')
  @ApiOperation({
    summary: 'The settlements that wait for a second admin (admin)',
    description:
      'Needs wallet.credit.view. The oldest first, at most 50, without the ones past their ' +
      'expiry. Names and emails of customers only for an admin who may see customers.',
  })
  @ApiOkResponse({ type: WaitingSettlementsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async listWaiting(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.waiting.execute(context, {});
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return waitingSettlementsBody(result.value);
  }

  @Post('settlements/:settlementId/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: "Approve another admin's pending settlement (admin, maker-checker)",
    description:
      DECISION + 'The wallet is emptied now, with every check made again. No body is read.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SETTLEMENT)
  @ApiOkResponse({ type: CreditSettlementBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: `${FORBIDDEN} or wallet.approver-is-requester`,
  })
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'wallet.settlement-not-found, wallet.customer-not-found or wallet.disabled',
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'wallet.settlement-decided, wallet.settlement-expired, wallet.balance-changed, ' +
      'wallet.credit-held or wallet.account-not-active',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'wallet.unavailable or access.unavailable',
  })
  async approveSettlement(
    @Call() context: CallContext,
    @Param('settlementId') settlementId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.approve.execute(context, { settlementId });
    this.#log('wallet.approve-settlement-route', context, result);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return creditSettlementBody(result.value);
  }

  @Post('settlements/:settlementId/reject')
  @HttpCode(200)
  @ApiOperation({
    summary: "Reject another admin's pending settlement (admin, maker-checker)",
    description: DECISION + 'The credit stays in the wallet.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SETTLEMENT)
  @ApiBody({ type: RejectSettlementRequest })
  @ApiOkResponse({ type: CreditSettlementBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: `${FORBIDDEN} or wallet.approver-is-requester`,
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'wallet.settlement-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'wallet.settlement-decided or wallet.settlement-expired',
  })
  async rejectSettlement(
    @Call() context: CallContext,
    @Param('settlementId') settlementId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['reasonCode']);
    if (invalid !== null) throw invalid;
    const { reasonCode } = requestBody as Record<string, unknown>;
    const result = await this.reject.execute(context, { settlementId, reasonCode });
    this.#log('wallet.reject-settlement-route', context, result);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return creditSettlementBody(result.value);
  }

  #log(
    msg: string,
    context: CallContext,
    result:
      | { readonly ok: true; readonly value: { readonly status: string } }
      | { readonly ok: false; readonly error: { readonly code: string } },
  ): void {
    this.#logger.log({
      msg,
      outcome: result.ok ? result.value.status : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
