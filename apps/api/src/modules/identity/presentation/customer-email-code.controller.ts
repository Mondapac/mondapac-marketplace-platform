import { Body, Controller, HttpCode, HttpException, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, MarketId } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { csrfTokenFor } from '../../../platform/call-context/csrf';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { readCookie, sessionCookie } from '../../../platform/call-context/session-cookie';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientAddressOf, clientOriginOf } from '../../../platform/rate-limit/client-origin';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import type { FieldProblem } from '../application/use-cases/register-customer.use-case';
import { CompleteEmailSignUp } from '../application/use-cases/complete-email-sign-up.use-case';
import { StartEmailSignIn } from '../application/use-cases/start-email-sign-in.use-case';
import { VerifyEmailSignInCode } from '../application/use-cases/verify-email-sign-in-code.use-case';
import { deviceOf } from '../domain/device';
import { isEmailCodeSource, type EmailCodeSource } from '../domain/email-sign-in-code';
import { fail, parseStringFields } from './customer-sign-up.controller';
import { ApiErrorBody } from './customer-sign-up.dto';
import { splitSignUpSource } from './sign-up-source.request';
import {
  EmailCodeSent,
  EmailCodeSignedUp,
  EmailCodeSignUpRequest,
  EmailCodeStartRequest,
  EmailCodeVerified,
  EmailCodeVerifyRequest,
} from './customer-email-code.dto';
import { splitPageLanguage } from './page-language.request';

/** The code cookie of the browser that asked (`__Host-`: this host, HTTPS, path /). */
export const emailCodeCookieName = (marketId: MarketId): string =>
  `__Host-code-customer-${marketId}`;
const emailCodeCookie = (marketId: MarketId, value: string, maxAge: number): string =>
  `${emailCodeCookieName(marketId)}=${value}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`;
const COOKIE_VALUE = /^mc1_[A-Za-z0-9_-]{43}$/;

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'code.invalid': 400,
  'code.expired': 400,
  'code.attempts-exhausted': 400,
  'code.locked': 429,
  'account.disabled': 403,
  'email-code.unavailable': 404,
  'request.busy': 503,
  'access.unavailable': 503,
});

/**
 * Customer sign-in with an emailed code over HTTP (buyer sign-in redesign phase 1, design v3
 * sections 3 and 8). Thin adapters: each route checks the body's shape, calls one use case
 * through its gate and maps the answer to the error format of identity design 5.2. JSON only;
 * anonymous identity routes under the stricter per-origin limit.
 *
 * - `POST email-code`: "Continue" with an email. 202 with the same body for every address; sets
 *   the code cookie of this browser (unless it keeps the one it holds).
 * - `POST email-code/verify`: the six digits. An existing account signs in (the session cookie
 *   is set and the code cookie cleared); an address without one answers `welcome-required`.
 * - `POST email-code/sign-up`: "Create account" on the Welcome step, with the optional first
 *   name; sets the session cookie and clears the code cookie.
 *
 * Every route logs its outcome code with the correlation id; never the email, the code, the
 * name, the cookie or a token.
 */
@ApiTags('identity')
@RateLimit('anonymous-identity')
@RoutePopulation('customer')
@Controller('identity/customer/email-code')
export class CustomerEmailCodeController {
  readonly #logger = new Logger('CustomerEmailCodeController');

  constructor(
    private readonly startEmailSignIn: StartEmailSignIn,
    private readonly verifyEmailSignInCode: VerifyEmailSignInCode,
    private readonly completeEmailSignUp: CompleteEmailSignUp,
  ) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Send a sign-in code to an email address',
    description:
      'The answer is the same for every address, with or without an account. A six-digit code ' +
      'is mailed (the same mail either way, in the language of the page when the request names ' +
      'it) that works for a few minutes and only in this ' +
      'browser; a new code replaces the earlier one. Mail is counted per address, per origin and ' +
      'per Market (the sign-up popup may use only its share of the Market’s number); above a ' +
      'limit, or within the resend gap, no mail goes and the answer is still ' +
      'the same.',
  })
  @ApiBody({ type: EmailCodeStartRequest })
  @ApiAcceptedResponse({
    type: EmailCodeSent,
    headers: { 'Set-Cookie': { description: 'The code cookie of this browser' } },
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid: the request carries an Authorization header (HF14)',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'request.csrf (a refused origin)' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable; email-code.unavailable answers 404',
  })
  async start(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<EmailCodeSent> {
    const outcome = await this.answerStart(context, request, response, body);
    this.log('identity.customer-email-code-start', context, outcomeOf(outcome));
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  @Post('verify')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check the emailed sign-in code',
    description:
      'Only in the browser that asked for it. An existing account signs in; an address without ' +
      'one answers welcome-required, and email-code/sign-up then creates the account.',
  })
  @ApiBody({ type: EmailCodeVerifyRequest })
  @ApiOkResponse({
    type: EmailCodeVerified,
    headers: { 'Set-Cookie': { description: 'The session cookie, on signed-in' } },
  })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description:
      'validation.failed; code.invalid (details.attemptsLeft); code.expired (ask for a new code); ' +
      'code.attempts-exhausted',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'account.disabled; request.csrf' })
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
  ): Promise<EmailCodeVerified> {
    const outcome = await this.answerVerify(context, request, response, body);
    this.log('identity.customer-email-code-verify', context, outcomeOf(outcome));
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  @Post('sign-up')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Create the customer account after a correct code (the Welcome step)',
    description:
      'Within the window the verify answer gave, in the same browser. The account is verified ' +
      'and has no password until the customer sets one. If an account appeared for the address ' +
      'meanwhile, this signs in to it (created: false). The optional source and arm are counted ' +
      'only when the account is created, and never with Sec-GPC: 1.',
  })
  @ApiBody({ type: EmailCodeSignUpRequest })
  @ApiOkResponse({
    type: EmailCodeSignedUp,
    headers: { 'Set-Cookie': { description: 'The session cookie' } },
  })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description: 'validation.failed (details.fields); code.expired (start again)',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'account.disabled; request.csrf' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'request.busy (the password-hash queue is full) or access.unavailable',
  })
  async signUp(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<EmailCodeSignedUp> {
    const outcome = await this.answerSignUp(context, request, response, body);
    this.log('identity.customer-email-code-sign-up', context, outcomeOf(outcome));
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  private async answerStart(
    context: CallContext,
    request: Request,
    response: Response,
    body: unknown,
  ): Promise<EmailCodeSent | HttpException> {
    if (request.is('application/json') !== 'application/json') {
      return fail(415, 'request.body-unsupported');
    }
    const page = splitPageLanguage(body);
    if (!page.ok) return fail(400, 'validation.failed', { fields: page.fields });
    const parsed = parseStartBody(page.rest);
    if (Array.isArray(parsed)) return fail(400, 'validation.failed', { fields: parsed });
    const { email, source } = parsed as ParsedStart;
    const origin = clientOriginOf(clientAddressFrom(request));
    if (origin === null) return fail(503, 'access.unavailable');
    const result = await this.startEmailSignIn.execute(context, {
      email,
      source,
      language: page.language,
      origin,
      browserToken: this.browserToken(context.market.marketId, request),
    });
    if (!result.ok) {
      const error = result.error;
      return error.code === 'validation.failed'
        ? fail(400, error.code, { fields: error.fields })
        : fail(STATUS[error.code] ?? 503, error.code);
    }
    const { browserToken, cookieSeconds, expiresInSeconds, resendAfterSeconds } = result.value;
    if (browserToken !== null) {
      response.setHeader(
        'Set-Cookie',
        emailCodeCookie(context.market.marketId, browserToken, cookieSeconds),
      );
    }
    response.setHeader('Cache-Control', 'no-store');
    return { code: 'email-code.sent', expiresInSeconds, resendAfterSeconds };
  }

  private async answerVerify(
    context: CallContext,
    request: Request,
    response: Response,
    body: unknown,
  ): Promise<EmailCodeVerified | HttpException> {
    if (request.is('application/json') !== 'application/json') {
      return fail(415, 'request.body-unsupported');
    }
    const fields = parseStringFields(body, ['code'] as const);
    if (Array.isArray(fields)) return fail(400, 'validation.failed', { fields });
    const client = this.clientOf(request);
    if (client === null) return fail(503, 'access.unavailable');
    const { marketId } = context.market;
    const result = await this.verifyEmailSignInCode.execute(context, {
      code: (fields as { code: string }).code,
      browserToken: this.browserToken(marketId, request),
      client,
    });
    response.setHeader('Cache-Control', 'no-store');
    if (result.ok) {
      const answer = result.value;
      if (answer.code === 'welcome-required') {
        return { code: answer.code, email: answer.email, windowSeconds: answer.windowSeconds };
      }
      response.setHeader('Set-Cookie', [
        emailCodeCookie(marketId, '', 0),
        sessionCookie('customer', marketId, answer.token, answer.absoluteLifetimeSeconds),
      ]);
      return { code: 'signed-in', csrfToken: csrfTokenFor(answer.token) };
    }
    const error = result.error;
    switch (error.code) {
      case 'validation.failed':
        return fail(400, error.code, { fields: error.fields });
      case 'code.invalid':
        return fail(400, error.code, { attemptsLeft: error.attemptsLeft });
      case 'code.locked':
        response.setHeader('Retry-After', String(error.retryAfterSeconds));
        return fail(429, error.code, { retryAfterSeconds: error.retryAfterSeconds });
      case 'account.disabled':
        response.setHeader('Set-Cookie', emailCodeCookie(marketId, '', 0));
        return fail(403, error.code);
      default:
        return fail(STATUS[error.code] ?? 503, error.code);
    }
  }

  private async answerSignUp(
    context: CallContext,
    request: Request,
    response: Response,
    body: unknown,
  ): Promise<EmailCodeSignedUp | HttpException> {
    if (request.is('application/json') !== 'application/json') {
      return fail(415, 'request.body-unsupported');
    }
    const split = splitSignUpSource(body, request);
    if (!split.ok) return fail(400, 'validation.failed', { fields: split.fields });
    const parsed = parseSignUpBody(split.rest);
    if (Array.isArray(parsed)) return fail(400, 'validation.failed', { fields: parsed });
    const client = this.clientOf(request);
    if (client === null) return fail(503, 'access.unavailable');
    const { marketId } = context.market;
    const result = await this.completeEmailSignUp.execute(context, {
      firstName: (parsed as { firstName: unknown }).firstName,
      signUpSource: split.signUpSource,
      browserToken: this.browserToken(marketId, request),
      client,
    });
    response.setHeader('Cache-Control', 'no-store');
    if (result.ok) {
      const { token, absoluteLifetimeSeconds, created } = result.value;
      response.setHeader('Set-Cookie', [
        emailCodeCookie(marketId, '', 0),
        sessionCookie('customer', marketId, token, absoluteLifetimeSeconds),
      ]);
      return { code: 'signed-in', created, csrfToken: csrfTokenFor(token) };
    }
    const error = result.error;
    if (error.code === 'validation.failed') return fail(400, error.code, { fields: error.fields });
    if (error.code === 'code.expired' || error.code === 'account.disabled') {
      response.setHeader('Set-Cookie', emailCodeCookie(marketId, '', 0));
    }
    return fail(STATUS[error.code] ?? 503, error.code);
  }

  /** This browser's code cookie when it holds exactly one well-formed value; else null. */
  private browserToken(marketId: MarketId, request: Request): string | null {
    const read = readCookie(request.headers.cookie, emailCodeCookieName(marketId));
    return read.kind === 'one' && COOKIE_VALUE.test(read.value) ? read.value : null;
  }

  /** The resolved client address (ADR-0037): forwarded headers are never trusted (Hassan I4). */
  private clientOf(request: Request) {
    const origin = clientOriginOf(clientAddressFrom(request));
    const address = clientAddressOf(clientAddressFrom(request));
    if (origin === null || address === null) return null;
    return { origin, address, device: deviceOf(request.get('user-agent')) };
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

interface ParsedStart {
  readonly email: string;
  readonly source: EmailCodeSource;
}

/** The body of `email-code`: the address, and optionally where it was asked for (a closed list). */
function parseStartBody(body: unknown): ParsedStart | readonly FieldProblem[] {
  const given = typeof body === 'object' && body !== null && Object.hasOwn(body, 'source');
  const fields = parseStringFields(
    body,
    given ? (['email', 'source'] as const) : (['email'] as const),
  );
  if (Array.isArray(fields)) return fields as readonly FieldProblem[];
  const { email, source = 'other' } = fields as { email: string; source?: string };
  if (!isEmailCodeSource(source)) return [{ path: 'source', code: 'invalid' }];
  return { email, source };
}

/** The rest of the Welcome body: a closed object with at most `firstName`, a string or null. */
function parseSignUpBody(
  body: unknown,
): { readonly firstName: string | null } | readonly { path: string; code: string }[] {
  if (body === undefined || body === null) return { firstName: null };
  if (typeof body !== 'object' || Array.isArray(body)) return [{ path: '', code: 'type' }];
  const record = body as Record<string, unknown>;
  const unknown = Object.keys(record).filter((key) => key !== 'firstName');
  if (unknown.length > 0) return [{ path: '', code: 'unknown-field' }];
  const value = Object.hasOwn(record, 'firstName') ? record['firstName'] : null;
  if (value !== null && value !== undefined && typeof value !== 'string') {
    return [{ path: 'firstName', code: 'type' }];
  }
  return { firstName: value ?? null };
}

/** The outcome code of an answer, for the log line. */
function outcomeOf(outcome: object): string {
  if (outcome instanceof HttpException) {
    const body = outcome.getResponse() as { code?: string };
    return body.code ?? String(outcome.getStatus());
  }
  return (outcome as { code: string }).code;
}
