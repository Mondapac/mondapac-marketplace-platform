import { Body, Controller, HttpCode, HttpException, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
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
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  AcceptsStorefrontOrigin,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { readCookie } from '../../../platform/call-context/session-cookie';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { CompleteSellerSignUp } from '../application/use-cases/complete-seller-sign-up.use-case';
import { OpenSellerSignUp } from '../application/use-cases/open-seller-sign-up.use-case';
import { RequestSellerSignUp } from '../application/use-cases/request-seller-sign-up.use-case';
import { ResendSellerSignUpCode } from '../application/use-cases/resend-seller-sign-up-code.use-case';
import { VerifySellerSignUpCode } from '../application/use-cases/verify-seller-sign-up-code.use-case';
import { adminBody, adminClient, type AdminRefusal } from './admin.answer';
import { fail } from './customer-sign-up.controller';
import { ApiErrorBody } from './customer-sign-up.dto';
import { outcomeOf, signedInAnswer } from './seller-sign-in.answer';
import {
  SellerSignUpCodeRequest,
  SellerSignUpCodeResent,
  SellerSignUpCodeSent,
  SellerSignUpCodeVerified,
  SellerSignUpCodeVerifyRequest,
  SellerSignUpOpened,
  SellerSignUpOpenRequest,
  SellerSignUpPasswordRequest,
} from './seller-sign-up-code.dto';
import { SellerSignedIn } from './seller.dto';

/** The cookie of the browser that opened a request (`__Host-`: this host, HTTPS, path /). */
export const signUpCookieName = (marketId: MarketId): string => `__Host-sign-up-seller-${marketId}`;
const signUpCookie = (marketId: MarketId, value: string, maxAge: number): string =>
  `${signUpCookieName(marketId)}=${value}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`;

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'password.rejected': 400,
  'reference.rejected': 400,
  'code.invalid': 400,
  'code.expired': 400,
  'code.attempts-exhausted': 400,
  'seller-sign-up.closed': 403,
  'account-exists': 409,
  'code.locked': 429,
  'request.busy': 503,
  'access.unavailable': 503,
});

/** After these the cookie finds nothing more: it is cleared with the answer. */
const ENDED: ReadonlySet<string> = new Set(['account-exists']);

/**
 * Seller sign-up with an emailed code over HTTP (ADR-0071 decision 6). Thin adapters: each route
 * checks the body's shape, calls one use case through its gate and maps the answer to the error
 * format of identity design 5.2. JSON only; anonymous identity routes under the stricter per-origin
 * limit.
 *
 * - `POST sign-up/code`: the public page's name and email. Also accepted from the buyer site
 *   (`@AcceptsStorefrontOrigin`); every other route accepts the seller panel only.
 * - `POST sign-up/code/open`: the panel swaps the reference of the URL fragment for its cookie.
 * - `POST sign-up/code/resend`: a new code for the request of this browser.
 * - `POST sign-up/code/verify`: the six digits.
 * - `POST sign-up/code/password`: the password; creates or claims the account and signs in.
 *
 * Every route logs its outcome code with the correlation id; never the name, the email, the
 * reference, the code, the password, the cookie or a token.
 */
@ApiTags('identity')
@RateLimit('anonymous-identity')
@RoutePopulation('seller')
@Controller('identity/seller/sign-up/code')
export class SellerSignUpCodeController {
  readonly #logger = new Logger('SellerSignUpCodeController');

  constructor(
    private readonly requestSignUp: RequestSellerSignUp,
    private readonly openSignUp: OpenSellerSignUp,
    private readonly resendCode: ResendSellerSignUpCode,
    private readonly verifyCode: VerifySellerSignUpCode,
    private readonly completeSignUp: CompleteSellerSignUp,
  ) {}

  @Post()
  @AcceptsStorefrontOrigin()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Start a seller sign-up: mail a code to an address',
    description:
      'Creates a request, not an account. The answer, the mail and the time are the same for ' +
      'every address, with or without a seller account. The reference opens the request once, on ' +
      'the seller panel. Above a mail limit, or within the resend gap, no mail goes and the ' +
      'answer looks the same.',
  })
  @ApiBody({ type: SellerSignUpCodeRequest })
  @ApiAcceptedResponse({ type: SellerSignUpCodeSent })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid: the request carries an Authorization header (HF14)',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'request.csrf (a refused origin) or seller-sign-up.closed',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  start(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SellerSignUpCodeSent> {
    return this.answer('identity.seller-sign-up-code-start', context, response, async () => {
      const input = adminBody(request, body, ['displayName', 'email'] as const);
      if (input instanceof HttpException) return input;
      const client = adminClient(request);
      if (client instanceof HttpException) return client;
      const result = await this.requestSignUp.execute(context, { ...input, origin: client.origin });
      return result.ok ? result.value : this.refusal(context, response, result.error);
    });
  }

  @Post('open')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Swap the reference for the cookie of this browser',
    description:
      'Once per reference, while its code works. From then on the code works only in this browser.',
  })
  @ApiBody({ type: SellerSignUpOpenRequest })
  @ApiOkResponse({
    type: SellerSignUpOpened,
    headers: { 'Set-Cookie': { description: 'The sign-up cookie of this browser' } },
  })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description: 'validation.failed; reference.rejected (one answer for every cause: start again)',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'request.csrf (a refused origin)' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  open(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SellerSignUpOpened> {
    return this.answer('identity.seller-sign-up-code-open', context, response, async () => {
      const input = adminBody(request, body, ['reference'] as const);
      if (input instanceof HttpException) return input;
      const result = await this.openSignUp.execute(context, input);
      if (!result.ok) return this.refusal(context, response, result.error);
      const { browserToken, cookieSeconds, ...opened } = result.value;
      response.setHeader(
        'Set-Cookie',
        signUpCookie(context.market.marketId, browserToken, cookieSeconds),
      );
      return opened;
    });
  }

  @Post('resend')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Send a new sign-up code',
    description:
      'Only in the browser that opened the request; send an empty JSON object. The older code ' +
      'stops working. Held by a mail limit, nothing changes and the answer is the same.',
  })
  @ApiAcceptedResponse({ type: SellerSignUpCodeResent })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description: 'validation.failed; code.expired (no open request here: start again)',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'request.csrf (a refused origin) or seller-sign-up.closed',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  resend(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SellerSignUpCodeResent> {
    return this.answer('identity.seller-sign-up-code-resend', context, response, async () => {
      const input = adminBody(request, body, [] as const);
      if (input instanceof HttpException) return input;
      const client = adminClient(request);
      if (client instanceof HttpException) return client;
      const { marketId } = context.market;
      const browserToken = this.browserToken(marketId, request);
      const result = await this.resendCode.execute(context, {
        browserToken,
        origin: client.origin,
      });
      if (!result.ok) return this.refusal(context, response, result.error);
      const { cookieSeconds, ...sent } = result.value;
      response.setHeader('Set-Cookie', signUpCookie(marketId, browserToken!, cookieSeconds));
      return sent;
    });
  }

  @Post('verify')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check the seller sign-up code',
    description:
      'Only in the browser that opened the request. Only a correct code tells whether the ' +
      'address already has a seller account.',
  })
  @ApiBody({ type: SellerSignUpCodeVerifyRequest })
  @ApiOkResponse({ type: SellerSignUpCodeVerified })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description:
      'validation.failed; code.invalid (details.attemptsLeft); code.attempts-exhausted (ask for ' +
      'a new code); code.expired',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'request.csrf (a refused origin)' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'code.locked (details.retryAfterSeconds, Retry-After); request.throttled',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  verify(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SellerSignUpCodeVerified> {
    return this.answer('identity.seller-sign-up-code-verify', context, response, async () => {
      const input = adminBody(request, body, ['code'] as const);
      if (input instanceof HttpException) return input;
      const client = adminClient(request);
      if (client instanceof HttpException) return client;
      const { marketId } = context.market;
      const result = await this.verifyCode.execute(context, {
        code: input.code,
        browserToken: this.browserToken(marketId, request),
        client,
      });
      if (!result.ok) return this.refusal(context, response, result.error);
      if (ENDED.has(result.value.code)) {
        response.setHeader('Set-Cookie', signUpCookie(marketId, '', 0));
      }
      return result.value;
    });
  }

  @Post('password')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set the password: create the seller account and sign in',
    description:
      'Once, after the correct code, in the same browser and within the window the verify answer ' +
      'gave. A sign-up of this address that nobody confirmed is taken over: its old password, ' +
      'second factor, links and sessions stop working.',
  })
  @ApiBody({ type: SellerSignUpPasswordRequest })
  @ApiOkResponse({
    type: SellerSignedIn,
    headers: { 'Set-Cookie': { description: 'The seller session cookie' } },
  })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description: 'validation.failed; password.rejected (details.rule); code.expired (start again)',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'request.csrf (a refused origin) or seller-sign-up.closed',
  })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'account-exists: the address got a confirmed account meanwhile; not changed',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'request.busy (the password-hash queue is full) or access.unavailable',
  })
  password(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SellerSignedIn> {
    return this.answer('identity.seller-sign-up-code-password', context, response, async () => {
      const input = adminBody(request, body, ['password'] as const);
      if (input instanceof HttpException) return input;
      const client = adminClient(request);
      if (client instanceof HttpException) return client;
      const { marketId } = context.market;
      const result = await this.completeSignUp.execute(context, {
        password: input.password,
        browserToken: this.browserToken(marketId, request),
        client,
      });
      if (!result.ok) return this.refusal(context, response, result.error);
      const signedIn = signedInAnswer(context, response, result.value);
      response.append('Set-Cookie', signUpCookie(marketId, '', 0));
      return signedIn;
    });
  }

  /** Runs one route: never cached, its outcome code logged, a refusal thrown. */
  private async answer<T extends { code: string }>(
    msg: string,
    context: CallContext,
    response: Response,
    run: () => Promise<T | HttpException>,
  ): Promise<T> {
    response.setHeader('Cache-Control', 'no-store');
    const outcome = await run();
    this.#logger.log({
      msg,
      outcome: outcomeOf(outcome),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  /** The error answer of a refused use case (5.2), clearing a cookie that is of no more use. */
  private refusal(
    context: CallContext,
    response: Response,
    error: AdminRefusal & { readonly attemptsLeft?: number },
  ): HttpException {
    if (ENDED.has(error.code)) {
      response.setHeader('Set-Cookie', signUpCookie(context.market.marketId, '', 0));
    }
    const status =
      STATUS[error.code] ??
      ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS] ??
      503;
    if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
    if (error.rule !== undefined) return fail(status, error.code, { rule: error.rule });
    if (error.attemptsLeft !== undefined) {
      return fail(status, error.code, { attemptsLeft: error.attemptsLeft });
    }
    if (error.retryAfterSeconds !== undefined) {
      response.setHeader('Retry-After', String(error.retryAfterSeconds));
      return fail(status, error.code, { retryAfterSeconds: error.retryAfterSeconds });
    }
    return fail(status, error.code);
  }

  /** This browser's sign-up cookie when it holds exactly one value; else null. */
  private browserToken(marketId: MarketId, request: Request): string | null {
    const read = readCookie(request.headers.cookie, signUpCookieName(marketId));
    return read.kind === 'one' ? read.value : null;
  }
}
