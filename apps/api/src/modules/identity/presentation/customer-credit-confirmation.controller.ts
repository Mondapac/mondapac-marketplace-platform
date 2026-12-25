import { Body, Controller, HttpCode, HttpException, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { ACCESS_DENIED_STATUS, type AccessDenied } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientAddressOf, clientOriginOf } from '../../../platform/rate-limit/client-origin';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import {
  StartCreditConfirmation,
  type StartCreditConfirmationFailure,
} from '../application/use-cases/start-credit-confirmation.use-case';
import {
  VerifyCreditConfirmation,
  type VerifyCreditConfirmationFailure,
} from '../application/use-cases/verify-credit-confirmation.use-case';
import { deviceOf } from '../domain/device';
import {
  CreditConfirmationSent,
  CreditConfirmationVerifyRequest,
  CreditConfirmed,
} from './customer-credit-confirmation.dto';
import { fail, parseStringFields } from './customer-sign-up.controller';
import { ApiErrorBody } from './customer-sign-up.dto';

type Refusal = StartCreditConfirmationFailure | VerifyCreditConfirmationFailure | AccessDenied;

const STATUS = {
  ...ACCESS_DENIED_STATUS,
  'validation.failed': 400,
  'code.expired': 400,
  'code.invalid': 400,
  'code.attempts-exhausted': 400,
  'code.locked': 429,
  'request.throttled': 429,
  'account.email-unverified': 403,
  'credit.locked': 409,
  'credit-confirmation.unavailable': 404,
} as const satisfies Record<Refusal['code'], number>;

/**
 * The buyer's confirmation before spending store credit (marketing 3.1e). Thin adapters: each
 * route reads the customer session cookie with its CSRF token and calls one use case. Neither the
 * requests nor the answers hold an address; logs hold outcome codes only (in the use cases).
 */
@ApiTags('identity')
@RoutePopulation('customer')
@RateLimit('anonymous-identity')
@Controller('identity/customer/credit-confirmation')
export class CustomerCreditConfirmationController {
  readonly #logger = new Logger('CustomerCreditConfirmationController');

  constructor(
    private readonly startCreditConfirmation: StartCreditConfirmation,
    private readonly verifyCreditConfirmation: VerifyCreditConfirmation,
  ) {}

  @Post()
  @HttpCode(202)
  @ReadsSession()
  @ApiOperation({
    summary: 'Mail a code that confirms the signed-in customer before store credit is spent',
    description:
      'To the verified address of the account. The code works in this session only and never ' +
      'signs in. Within the resend gap no new mail goes, and the answer has the times of the ' +
      'current code.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiAcceptedResponse({ type: CreditConfirmationSent })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'request.csrf, access.denied or account.email-unverified',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'credit-confirmation.unavailable' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'credit.locked (details.until): the sign-in details changed lately',
  })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async start(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CreditConfirmationSent> {
    response.setHeader('Cache-Control', 'no-store');
    const origin = clientOriginOf(clientAddressFrom(request));
    if (origin === null) throw this.noAddress(context);
    const result = await this.startCreditConfirmation.execute(context, { origin });
    if (!result.ok) throw refusal(response, result.error);
    return result.value;
  }

  @Post('verify')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Check the mailed code and confirm this session' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: CreditConfirmationVerifyRequest })
  @ApiOkResponse({ type: CreditConfirmed })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description:
      'validation.failed; code.invalid (details.attemptsLeft); code.expired (ask for a new ' +
      'code); code.attempts-exhausted',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'credit-confirmation.unavailable' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'credit.locked (details.until)' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'code.locked (details.retryAfterSeconds, Retry-After); request.throttled',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async verify(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<CreditConfirmed> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const fields = parseStringFields(body, ['code'] as const);
    if (Array.isArray(fields)) throw fail(400, 'validation.failed', { fields });
    const origin = clientOriginOf(clientAddressFrom(request));
    const address = clientAddressOf(clientAddressFrom(request));
    if (origin === null || address === null) throw this.noAddress(context);
    const result = await this.verifyCreditConfirmation.execute(context, {
      code: (fields as { code: string }).code,
      client: { origin, address, device: deviceOf(request.get('user-agent')) },
    });
    if (!result.ok) throw refusal(response, result.error);
    return result.value;
  }

  private noAddress(context: CallContext): HttpException {
    this.#logger.warn({
      msg: 'identity.credit-confirmation.no-client-address',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return fail(503, 'access.unavailable');
  }
}

function refusal(response: Response, error: Refusal): HttpException {
  const status = STATUS[error.code];
  switch (error.code) {
    case 'validation.failed':
      return fail(status, error.code, { fields: error.fields });
    case 'code.invalid':
      return fail(status, error.code, { attemptsLeft: error.attemptsLeft });
    case 'code.locked':
      response.setHeader('Retry-After', String(error.retryAfterSeconds));
      return fail(status, error.code, { retryAfterSeconds: error.retryAfterSeconds });
    case 'credit.locked':
      return fail(status, error.code, { until: error.until.toString() });
    default:
      return fail(status, error.code);
  }
}
