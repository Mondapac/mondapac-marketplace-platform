import { Body, Controller, HttpCode, HttpException, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, MarketId } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { csrfTokenFor } from '../../../platform/call-context/csrf';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import {
  readCookie,
  sessionCookie,
  sessionCookieName,
} from '../../../platform/call-context/session-cookie';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientAddressOf, clientOriginOf } from '../../../platform/rate-limit/client-origin';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ConfirmOneTapSignUp } from '../application/use-cases/confirm-one-tap-sign-up.use-case';
import { DismissOneTap } from '../application/use-cases/dismiss-one-tap.use-case';
import type { FieldProblem } from '../application/use-cases/register-customer.use-case';
import { SignInWithOneTap } from '../application/use-cases/sign-in-with-one-tap.use-case';
import { StartOneTap } from '../application/use-cases/start-one-tap.use-case';
import { deviceOf } from '../domain/device';
import {
  OneTapAnswer,
  OneTapConfirmed,
  OneTapConfirmRequest,
  OneTapCredentialRequest,
  OneTapStarted,
} from './customer-google-one-tap.dto';
import { fail, parseStringFields } from './customer-sign-up.controller';
import { ApiErrorBody } from './customer-sign-up.dto';
import { splitSignUpSource } from './sign-up-source.request';

const PROVIDER = 'google' as const;

/**
 * The largest body with a credential: an ID token is about 1.2 KB. Checked on the parsed body, so it
 * holds however the request's address is written; the parser itself stops at its general limit.
 */
const MAX_CREDENTIAL_BODY_BYTES = 4096;
const isTooLarge = (body: unknown): boolean =>
  Buffer.byteLength(JSON.stringify(body) ?? '') > MAX_CREDENTIAL_BODY_BYTES;

/** The secret behind this browser's nonce, and its confirm ticket: one cookie each. */
const flowCookieName = (marketId: MarketId): string => `__Host-one-tap-customer-${marketId}`;
const ticketCookieName = (marketId: MarketId): string =>
  `__Host-one-tap-ticket-customer-${marketId}`;
/** `SameSite=Strict`: nothing of One Tap comes from another site, unlike the redirect flow. */
const strictCookie = (name: string, value: string, maxAge: number): string =>
  `${name}=${value}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`;

/** The HTTP answer of each refusal: every doubt about a credential is the same `one-tap.rejected`. */
const ANSWER: Readonly<Record<string, readonly [status: number, code: string]>> = Object.freeze({
  'sign-in-provider.not-configured': [404, 'sign-in-provider.not-configured'],
  'flow.rejected': [400, 'one-tap.rejected'],
  'provider.rejected': [400, 'one-tap.rejected'],
  'email.unverified': [400, 'one-tap.rejected'],
  'credential.used': [400, 'one-tap.rejected'],
  'ticket.expired': [400, 'one-tap.expired'],
  'account.disabled': [403, 'account.disabled'],
  'session.exists': [409, 'session.exists'],
  'request.busy': [503, 'request.busy'],
});
const refusal = (code: string): HttpException => {
  const [status, answered] = ANSWER[code] ?? [503, 'access.unavailable'];
  return fail(status, answered);
};

/** What a route answers, with the outcome its log line names (a refusal's own code). */
interface Outcome<T> {
  readonly logged: string;
  readonly answer: T | HttpException;
}
const refused = (code: string): Outcome<never> => ({ logged: code, answer: refusal(code) });
const invalid = (fields: readonly FieldProblem[]): Outcome<never> => ({
  logged: 'validation.failed',
  answer: fail(400, 'validation.failed', { fields }),
});
const notJson = (): Outcome<never> => ({
  logged: 'request.body-unsupported',
  answer: fail(415, 'request.body-unsupported'),
});

/**
 * Google One Tap for guests over HTTP (guest sign-up phase 4), switched on per Market
 * (`identity.socialSignIn.google.oneTap`). Thin adapters: each route checks the request's shape and
 * calls one use case, which checks the switches again.
 *
 * - `POST start`: a nonce for Google's window; its secret goes into this browser's cookie.
 * - `POST ` (the root): the credential. Signs a connected account in, or answers `link-required` or
 *   `confirm-needed`; the last sets the ticket cookie and creates nothing.
 * - `POST confirm`: "Create account".
 * - `POST dismiss`: "Not now".
 *
 * A guest has no session and so no CSRF token. What protects the routes is the origin check of the
 * actor guard, the stricter one of the site's relay, and the two `SameSite=Strict` cookies: the
 * credential must carry the nonce of this browser's own secret. A browser that sends any customer
 * session cookie is refused (`session.exists`), so nobody's session is ever replaced.
 *
 * Only `start` answers a nonce. No route logs or answers the credential, a ticket, the address or the
 * person's Google id; the page reads the address for the confirm step from the credential it holds.
 */
@ApiTags('identity')
@RoutePopulation('customer')
@Controller('identity/customer/social/google/one-tap')
export class CustomerGoogleOneTapController {
  readonly #logger = new Logger('CustomerGoogleOneTapController');

  constructor(
    private readonly startOneTap: StartOneTap,
    private readonly signInWithOneTap: SignInWithOneTap,
    private readonly confirmOneTapSignUp: ConfirmOneTapSignUp,
    private readonly dismissOneTap: DismissOneTap,
  ) {}

  @Post('start')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Start Google One Tap',
    description:
      'Call it once, just before Google’s window is asked for. Answers the nonce and sets the ' +
      'cookie it belongs to. Nothing is stored.',
  })
  @ApiOkResponse({
    type: OneTapStarted,
    headers: { 'Set-Cookie': { description: 'The One Tap cookie of this browser' } },
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'request.csrf (a refused origin)' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'sign-in-provider.not-configured' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'session.exists' })
  async start(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OneTapStarted> {
    return this.answer('identity.customer-one-tap-start', context, response, async () => {
      if (hasSession(context, request)) return refused('session.exists');
      const started = await this.startOneTap.execute(context, { provider: PROVIDER });
      if (!started.ok) return refused(started.error.code);
      const { nonce, flowSecret, flowSeconds } = started.value;
      response.setHeader(
        'Set-Cookie',
        strictCookie(flowCookieName(context.market.marketId), flowSecret, flowSeconds),
      );
      return { logged: 'started', answer: { code: 'one-tap.started', nonce } };
    });
  }

  @Post()
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({
    summary: 'Sign in with the credential of Google One Tap',
    description:
      'Works once, in the browser that started, at most ten minutes after Google issued the ' +
      'credential. Creates no account: a person without one gets confirm-needed and a cookie for ' +
      'the confirm step. At most 4 KiB.',
  })
  @ApiBody({ type: OneTapCredentialRequest })
  @ApiOkResponse({
    type: OneTapAnswer,
    headers: {
      'Set-Cookie': { description: 'The session cookie, or the cookie of the confirm step' },
    },
  })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description: 'validation.failed (details.fields); one-tap.rejected (start again)',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'account.disabled; request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'sign-in-provider.not-configured' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'session.exists' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'request.body-too-large' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async credential(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<OneTapAnswer> {
    return this.answer<OneTapAnswer>('identity.customer-one-tap', context, response, async () => {
      const { marketId } = context.market;
      if (hasSession(context, request)) return refused('session.exists');
      if (request.is('application/json') !== 'application/json') return notJson();
      if (isTooLarge(body)) {
        return {
          logged: 'request.body-too-large',
          answer: fail(413, 'request.body-too-large'),
        };
      }
      const fields = parseStringFields(body, ['credential'] as const);
      if (Array.isArray(fields)) return invalid(fields as readonly FieldProblem[]);
      const client = clientOf(request);
      if (client === null) return refused('access.unavailable');
      const result = await this.signInWithOneTap.execute(context, {
        provider: PROVIDER,
        credential: (fields as { credential: string }).credential,
        flowSecret: cookieOf(request, flowCookieName(marketId)),
        client,
      });
      const flowDone = strictCookie(flowCookieName(marketId), '', 0);
      if (!result.ok) {
        const refusedWith = refused(result.error.code);
        // An outage leaves the flow for another try; every other refusal ends it. The ticket cookie
        // stays: a repeated request must not take the confirm step from the one that succeeded.
        if (refusedWith.answer.getStatus() !== 503) {
          response.setHeader('Set-Cookie', flowDone);
        }
        return refusedWith;
      }
      const value = result.value;
      switch (value.code) {
        case 'signed-in':
          response.setHeader('Set-Cookie', [
            flowDone,
            strictCookie(ticketCookieName(marketId), '', 0),
            sessionCookie('customer', marketId, value.token, value.absoluteLifetimeSeconds),
          ]);
          return {
            logged: value.code,
            answer: { code: value.code, csrfToken: csrfTokenFor(value.token) },
          };
        case 'confirm-needed':
          response.setHeader('Set-Cookie', [
            flowDone,
            strictCookie(ticketCookieName(marketId), value.ticket, value.ticketSeconds),
          ]);
          return {
            logged: value.code,
            answer: { code: value.code, windowSeconds: value.ticketSeconds },
          };
        case 'link-required':
          // Also ends an earlier person's confirm step in this browser.
          response.setHeader('Set-Cookie', [
            flowDone,
            strictCookie(ticketCookieName(marketId), '', 0),
          ]);
          return { logged: value.code, answer: { code: value.code } };
      }
    });
  }

  @Post('confirm')
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({
    summary: 'Create the customer account after Google One Tap',
    description:
      'Within the window of confirm-needed, in the same browser, once. The account is verified and ' +
      'has no password until the customer sets one. If the address got an account meanwhile, the ' +
      'answer is link-required. The optional source (other) and arm are counted only when the ' +
      'account is created, and never with Sec-GPC: 1.',
  })
  @ApiBody({ type: OneTapConfirmRequest })
  @ApiOkResponse({
    type: OneTapConfirmed,
    headers: { 'Set-Cookie': { description: 'The session cookie, on signed-in' } },
  })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description: 'validation.failed (details.fields); one-tap.expired (start again)',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'account.disabled; request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'sign-in-provider.not-configured' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'session.exists' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'request.busy (the password-hash queue is full) or access.unavailable',
  })
  async confirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<OneTapConfirmed> {
    return this.answer<OneTapConfirmed>(
      'identity.customer-one-tap-confirm',
      context,
      response,
      async () => {
        const { marketId } = context.market;
        if (hasSession(context, request)) return refused('session.exists');
        if (request.is('application/json') !== 'application/json') return notJson();
        const split = splitSignUpSource(body, request);
        if (!split.ok) return invalid(split.fields);
        const rest = parseStringFields(split.rest, [] as const);
        if (Array.isArray(rest)) return invalid(rest as readonly FieldProblem[]);
        // One Tap is no part of the popup, the cart or checkout: it is counted as `other` only.
        if (split.signUpSource !== null && split.signUpSource.source !== 'other') {
          return invalid([{ path: 'source', code: 'invalid' }]);
        }
        const client = clientOf(request);
        if (client === null) return refused('access.unavailable');
        const result = await this.confirmOneTapSignUp.execute(context, {
          provider: PROVIDER,
          ticket: cookieOf(request, ticketCookieName(marketId)),
          client,
          signUpSource: split.signUpSource,
        });
        const ticketDone = strictCookie(ticketCookieName(marketId), '', 0);
        if (!result.ok) {
          const refusedWith = refused(result.error.code);
          if (refusedWith.answer.getStatus() !== 503) {
            response.setHeader('Set-Cookie', ticketDone);
          }
          return refusedWith;
        }
        const value = result.value;
        if (value.code === 'link-required') {
          response.setHeader('Set-Cookie', ticketDone);
          return { logged: value.code, answer: { code: value.code } };
        }
        const { token, absoluteLifetimeSeconds, created } = value;
        response.setHeader('Set-Cookie', [
          ticketDone,
          sessionCookie('customer', marketId, token, absoluteLifetimeSeconds),
        ]);
        return {
          logged: created ? 'signed-up' : 'signed-in',
          answer: { code: 'signed-in', created, csrfToken: csrfTokenFor(token) },
        };
      },
    );
  }

  @Post('dismiss')
  @HttpCode(204)
  @RateLimit('anonymous-identity')
  @ApiOperation({
    summary: '“Not now” on the confirm step of Google One Tap',
    description: 'Deletes what is kept for the confirm step. The same answer without one.',
  })
  @ApiNoContentResponse({ description: 'Nothing is kept' })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'request.csrf (a refused origin)' })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'sign-in-provider.not-configured (what was kept is deleted all the same)',
  })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async dismiss(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    return this.answer<void>('identity.customer-one-tap-dismiss', context, response, async () => {
      const { marketId } = context.market;
      response.setHeader('Set-Cookie', [
        strictCookie(flowCookieName(marketId), '', 0),
        strictCookie(ticketCookieName(marketId), '', 0),
      ]);
      const result = await this.dismissOneTap.execute(context, {
        provider: PROVIDER,
        ticket: cookieOf(request, ticketCookieName(marketId)),
      });
      return result.ok ? { logged: 'dismissed', answer: undefined } : refused(result.error.code);
    });
  }

  /** Runs one route, logs its outcome (a code only) and answers or throws. */
  private async answer<T>(
    msg: string,
    context: CallContext,
    response: Response,
    run: () => Promise<Outcome<T>>,
  ): Promise<T> {
    response.setHeader('Cache-Control', 'no-store');
    const { logged, answer } = await run();
    this.#logger.log({
      msg,
      outcome: logged,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (answer instanceof HttpException) throw answer;
    return answer;
  }
}

/**
 * Whether the browser sent a customer session cookie, live or not, readable or not. Its own site
 * clears a dead one at the next session read, so refusing on the name alone is safe and simple.
 */
const hasSession = (context: CallContext, request: Request): boolean =>
  readCookie(request.headers.cookie, sessionCookieName('customer', context.market.marketId))
    .kind !== 'absent';

const cookieOf = (request: Request, name: string): string | null => {
  const read = readCookie(request.headers.cookie, name);
  return read.kind === 'one' ? read.value : null;
};

/** The resolved client address (ADR-0037): forwarded headers are never trusted (Hassan I4). */
function clientOf(request: Request) {
  const origin = clientOriginOf(clientAddressFrom(request));
  const address = clientAddressOf(clientAddressFrom(request));
  if (origin === null || address === null) return null;
  return { origin, address, device: deviceOf(request.get('user-agent')) };
}
