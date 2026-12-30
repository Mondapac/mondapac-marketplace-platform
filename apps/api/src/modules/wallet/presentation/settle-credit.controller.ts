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
import type { TakeBackCreditSource } from '../application/take-back-flow';
import { TakeBackCredit } from '../application/use-cases/take-back-credit.use-case';
import { ViewTakeBack } from '../application/use-cases/view-take-back.use-case';
import { ApproveSettlement } from '../application/use-cases/approve-settlement.use-case';
import { ListWaitingSettlements } from '../application/use-cases/list-waiting-settlements.use-case';
import { RejectSettlement } from '../application/use-cases/reject-settlement.use-case';
import { SettleCredit } from '../application/use-cases/settle-credit.use-case';
import { closedBody, refusal } from './http-answers';
import { TakeBackCreditRequest, TakeBackViewBody, takeBackViewBody } from './admin-credit.dto';
import {
  ApproveSettlementRequest,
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
const CREDIT = {
  name: 'requestId',
  format: 'uuid',
  description: 'An admin credit that was given.',
};
const GRANT = {
  name: 'grantId',
  format: 'uuid',
  description: 'The wallet grant of cashback or of an invite reward that was credited.',
};
const NO_GRANT =
  'wallet.credit-request-not-found (no promotion gave credit with this grant) or wallet.disabled';
const FORBIDDEN =
  'access.denied, request.csrf, second-factor.required (details.actionKey: wallet.credit.settle, ' +
  'details.subject: what the code must be given for) or second-factor.enrolment-required';
const DECISION =
  'Needs wallet.credit.approve (protected) and a fresh two-step proof for ' +
  '`wallet.credit.settle` given for this decision. The admin who asked cannot decide. Refused in ' +
  'an acting-as session. Audited. ';

/**
 * Settling a customer's store credit before their account is deleted, taking back a credit that
 * an admin or a promotion gave, and the decision of a second admin above the caps. A thin adapter.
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
    private readonly takeBack: TakeBackCredit,
    private readonly takeBackView: ViewTakeBack,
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

  @Get('credit-requests/:requestId/take-back')
  @ApiOperation({
    summary: 'What is left of one admin credit, for taking it back (admin)',
    description:
      'Needs wallet.credit.settle. The credit as it stands now, and how much the calling admin ' +
      'takes back without a second admin. Refused in an acting-as session.',
  })
  @ApiParam(CREDIT)
  @ApiOkResponse({ type: TakeBackViewBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'wallet.credit-request-not-found (also when it was not given) or wallet.disabled',
  })
  async viewTakeBack(
    @Call() context: CallContext,
    @Param('requestId') creditRequestId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.takeBackView.execute(context, { creditRequestId });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return takeBackViewBody(result.value);
  }

  @Post('credit-requests/:requestId/take-back')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Take back a wrong credit that an admin gave, or a part of it (admin)',
    description:
      'Needs wallet.credit.settle (protected) and a fresh two-step proof for ' +
      '`wallet.credit.settle`, given for exactly this take-back: the refusal names its subject. ' +
      'Only what is left of this credit; the credit itself stays as it was given and a new ' +
      'journal says what was taken. Above the per-issue limit (with what was taken back of ' +
      'the same credit before) or the daily limit of the admin (with their ' +
      'settlements) nothing moves yet: the answer is `pending` and a second admin decides. The ' +
      'same idempotencyKey with the same request answers the first result again. The customer gets ' +
      'an email once it is taken. Refused in an acting-as session. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(CREDIT)
  @ApiBody({ type: TakeBackCreditRequest })
  @ApiCreatedResponse({ type: CreditSettlementBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: FORBIDDEN })
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'wallet.credit-request-not-found (also when it was not given) or wallet.disabled',
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'wallet.balance-changed (less is left), wallet.settlement-pending, ' +
      'wallet.account-not-active or idempotency.key-reused',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'wallet.unavailable or access.unavailable',
  })
  takeBackCredit(
    @Call() context: CallContext,
    @Param('requestId') creditRequestId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    return this.#takeBack(context, { creditRequestId }, request, response, requestBody);
  }

  @Get('promotion-credits/:grantId/take-back')
  @ApiOperation({
    summary: 'What is left of one credit that a promotion gave, for taking it back (admin)',
    description:
      'Needs wallet.credit.settle. As for an admin credit. Refused in an acting-as session.',
  })
  @ApiParam(GRANT)
  @ApiOkResponse({ type: TakeBackViewBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: NO_GRANT })
  async viewPromotionTakeBack(
    @Call() context: CallContext,
    @Param('grantId') grantJournalId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.takeBackView.execute(context, { grantJournalId });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return takeBackViewBody(result.value);
  }

  @Post('promotion-credits/:grantId/take-back')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Take back cashback or an invite reward after misuse, or a part of it (admin)',
    description:
      'Needs wallet.credit.settle (protected) and a fresh two-step proof for ' +
      '`wallet.credit.settle`, given for exactly this take-back. The same rules, limits and second ' +
      'admin as for an admin credit. For cashback that a seller paid, the seller gets back what was ' +
      'taken. The customer gets an email once it is taken. Refused in an acting-as session. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(GRANT)
  @ApiBody({ type: TakeBackCreditRequest })
  @ApiCreatedResponse({ type: CreditSettlementBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: FORBIDDEN })
  @ApiNotFoundResponse({ ...ERROR, description: NO_GRANT })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'wallet.balance-changed (less is left), wallet.settlement-pending, ' +
      'wallet.account-not-active or idempotency.key-reused',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'wallet.unavailable or access.unavailable',
  })
  takeBackPromotionCredit(
    @Call() context: CallContext,
    @Param('grantId') grantJournalId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    return this.#takeBack(context, { grantJournalId }, request, response, requestBody);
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
      DECISION +
      'It is carried out now, with every check made again. The optional body says which kind of ' +
      'request was shown.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SETTLEMENT)
  @ApiBody({ type: ApproveSettlementRequest, required: false })
  @ApiOkResponse({ type: CreditSettlementBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: `${FORBIDDEN} or wallet.approver-is-requester`,
  })
  @ApiNotFoundResponse({
    ...ERROR,
    description:
      'wallet.settlement-not-found, wallet.customer-not-found, wallet.credit-request-not-found or ' +
      'wallet.disabled',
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
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    // A panel of the release before sends no body: it shows settlements only.
    const sent = request.is('application/json') === 'application/json';
    const invalid = sent ? closedBody(request, requestBody, ['kind']) : null;
    if (invalid !== null) throw invalid;
    const kind = sent ? (requestBody as Record<string, unknown>).kind : undefined;
    const result = await this.approve.execute(context, { settlementId, kind });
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

  async #takeBack(
    context: CallContext,
    source: TakeBackCreditSource,
    request: Request,
    response: Response,
    requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'amount',
      'currency',
      'reasonCode',
      'ticketRef',
      'idempotencyKey',
    ]);
    if (invalid !== null) throw invalid;
    const body = requestBody as Record<string, unknown>;
    const result = await this.takeBack.execute(context, {
      ...source,
      amount: body.amount,
      currency: body.currency,
      reasonCode: body.reasonCode,
      ticketRef: body.ticketRef,
      idempotencyKey: body.idempotencyKey,
    });
    this.#log('wallet.take-back-credit-route', context, result);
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
