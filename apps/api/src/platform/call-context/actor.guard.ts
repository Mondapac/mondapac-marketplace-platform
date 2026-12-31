import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { isActingAsSeller, isMinted, parseId } from '@mondapac/shared-kernel';
import type { MarketContext, Population } from '@mondapac/shared-kernel';
import { anonymousActor } from '@mondapac/shared-kernel/contexts';
import { AUTHENTICATOR, type ActingViewRequest, type Authenticator } from '../authz/authenticator';
import { MarketRegistry } from '../market-config/market-registry';
import { isMarketContextExempt } from '../market-context/market-context.guard';
import { marketContextOf } from '../market-context/market.decorator';
import { clientAddressKeyIdOf } from '../http/client-address';
import {
  CSRF_HEADER,
  csrfTokenFor,
  csrfTokenMatches,
  isStorefrontKeyId,
  isUnsafeMethod,
  originRefused,
  storefrontOriginMatches,
} from './csrf';
import { callContextOf } from './call-context.decorator';
import { attachActor } from './request-actor';
import { clearedSessionCookie, readCookie, sessionCookieName } from './session-cookie';
import { recordSessionCsrfToken } from './session-csrf-token';
import { BACKGROUND_POLL_HEADER, MAY_POLL_IN_BACKGROUND } from './background-poll';
import {
  OPEN_TO_ACTING_AS,
  READS_SESSION,
  routePopulationOf,
  STOREFRONT_ORIGIN,
} from './route-population.decorator';

/** The answer codes of this guard (identity design 5.2). */
export const SESSION_INVALID = 'session.invalid';
export const REQUEST_CSRF = 'request.csrf';
/** An admin inside a seller's panel asked to change something (ADR-0088): they may only look. */
export const ACTING_AS_REFUSED = 'access.acting-as-refused';
const UNAVAILABLE = 'access.unavailable';

type Refusal =
  'session.invalid' | 'request.csrf' | 'access.acting-as-refused' | 'access.unavailable';
const STATUS: Readonly<Record<Refusal, number>> = {
  'session.invalid': 401,
  'request.csrf': 403,
  'access.acting-as-refused': 403,
  'access.unavailable': 503,
};

/** The route of a request, from our own decorators, and the record it names (ADR-0088). */
function viewOf(context: ExecutionContext): ActingViewRequest {
  const pathOf = (target: object): string => {
    const path: unknown = Reflect.getMetadata(PATH_METADATA, target);
    return typeof path === 'string' ? path.replace(/^\/+|\/+$/g, '') : '';
  };
  const params = context.switchToHttp().getRequest<{ params?: Record<string, unknown> }>().params;
  const recordId = Object.values(params ?? {}).find(
    (value): value is string => typeof value === 'string' && parseId(value).ok,
  );
  return {
    route: [pathOf(context.getClass()), pathOf(context.getHandler())].filter(Boolean).join('/'),
    recordId: recordId ?? null,
  };
}

/**
 * Attaches the actor of every market-scoped request (platform-foundations 5.2 rule 4; identity
 * design 6.2 to 6.4): the third global guard, after the Market guard and the rate limiter, so a
 * refused or throttled request never gets this far. In order:
 *
 * 1. **`Authorization` header** (HF14): any request that carries one is `session.invalid` (401).
 *    Phase 2 issues cookie sessions only; the bearer transport is a later branch here (6.4).
 * 2. **Origin checks** (HF14): the route's population is its controller's `@RoutePopulation`,
 *    never the session's. A request with an unsafe method, with or without a session, is
 *    `request.csrf` (403) when its route has no population, when `Sec-Fetch-Site` is present
 *    and not `same-origin`, or when `Origin` is present and not on the Market's
 *    `allowedOrigins` of that population. Admin and seller routes also refuse a request
 *    without either header (`ORIGIN_HEADERS_REQUIRED`). A seller route marked
 *    `@AcceptsStorefrontOrigin` (seller sign-up and its resend only) also accepts the Market's
 *    `customer` origins, with `Sec-Fetch-Site: same-origin` and a client address proved under a
 *    storefront key (ADR-0037); the seller list itself never holds the storefront.
 * 3. **Session cookie**: a route reads a session only when it is marked `@ReadsSession()`;
 *    otherwise its actor is the Market's anonymous actor, whatever cookie came with it (sign-in
 *    and sign-up). The guard reads only the cookie named for the route's population and the
 *    request's Market; a name that appears twice, or a malformed value, is `session.invalid`
 *    (HF7). No cookie: the anonymous actor, and the use case's rule decides.
 * 4. **CSRF token**: with an unsafe method the request must carry `x-csrf-token`, equal to the
 *    HMAC of the session token, compared in constant time before anything is read; otherwise
 *    `request.csrf`.
 * 5. **Authenticator** (identity's): a rejected credential is `session.invalid` with the cookie
 *    cleared; an exception is `access.unavailable` (503, fail closed). The actor must be of the
 *    route's population and of the request's Market. On a route marked `@MayPollInBackground`, a
 *    request that says it is a hidden tab's poll does not refresh the session's last-seen time;
 *    everywhere else that header is ignored.
 *
 * 6. **An admin inside a seller's panel** ("Login as Seller", SEL-08, ADR-0088) may only look: an
 *    unsafe method is `access.acting-as-refused` (403) on every route but the one marked
 *    `@OpenToActingAs` (closing the panel), and a read is first put in the audit log; when it
 *    cannot be, the answer is `access.unavailable`.
 *
 * Forwarded headers are never read (Hassan I4). The token is never logged; a refusal is logged
 * with its reason and the correlation id.
 */
@Injectable()
export class ActorGuard implements CanActivate {
  readonly #logger = new Logger('ActorGuard');

  constructor(
    private readonly reflector: Reflector,
    private readonly markets: MarketRegistry,
    @Inject(AUTHENTICATOR) private readonly authenticator: Authenticator,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      throw new Error('ActorGuard attaches the actor of HTTP requests only');
    }
    if (isMarketContextExempt(context.getClass())) return true;
    const http = context.switchToHttp();
    const request = http.getRequest<IncomingMessage & { id?: unknown }>();
    const response = http.getResponse<ServerResponse>();
    const market = marketContextOf(request);
    // The class's own population only (never a method's): the start-up check refuses a
    // `@RoutePopulation` on a method, and this read ignores one all the same.
    const population = routePopulationOf(context.getClass());
    const readsSession =
      population !== undefined &&
      this.reflector.getAllAndOverride<boolean | undefined>(READS_SESSION, [
        context.getHandler(),
        context.getClass(),
      ]) === true;
    const refuse = (code: Refusal, reason: string): never =>
      this.refuse(request, response, market, population, readsSession, code, reason);

    if (request.headers.authorization !== undefined) {
      refuse(SESSION_INVALID, 'authorization-header');
    }
    const unsafe = isUnsafeMethod(request.method);
    if (unsafe) {
      // Fail closed: an unsafe route with no population has no allow-list to check against.
      if (population === undefined) return refuse(REQUEST_CSRF, 'no-route-population');
      const origins = this.markets.get(market.marketId).allowedOrigins;
      if (originRefused(request.headers, population, origins[population])) {
        const storefrontRoute =
          population === 'seller' &&
          this.reflector.get<boolean | undefined>(STOREFRONT_ORIGIN, context.getHandler()) === true;
        if (!storefrontRoute || !storefrontOriginMatches(request.headers, origins.customer)) {
          refuse(REQUEST_CSRF, 'origin');
        }
        if (!isStorefrontKeyId(clientAddressKeyIdOf(request))) {
          refuse(REQUEST_CSRF, 'storefront-unproven');
        }
        // Accepted through the storefront exception: marked so the new public path can be
        // watched. The route, Market and correlation id only.
        this.#logger.log({
          msg: 'actor.storefront-origin',
          route: context.getHandler().name,
          marketId: market.marketId,
          correlationId: request.id ?? null,
        });
      }
    }
    if (!readsSession || population === undefined) {
      attachActor(request, anonymousActor(market));
      return true;
    }

    const cookie = readCookie(
      request.headers.cookie,
      sessionCookieName(population, market.marketId),
    );
    if (cookie.kind === 'refused') refuse(SESSION_INVALID, 'cookie-refused');
    if (cookie.kind !== 'one') {
      attachActor(request, anonymousActor(market));
      return true;
    }
    if (unsafe && !csrfTokenMatches(cookie.value, request.headers[CSRF_HEADER])) {
      refuse(REQUEST_CSRF, 'csrf-token');
    }

    const background =
      request.headers[BACKGROUND_POLL_HEADER] === '1' &&
      this.reflector.get<boolean | undefined>(MAY_POLL_IN_BACKGROUND, context.getHandler()) ===
        true;
    let authenticated;
    try {
      const credential = { token: cookie.value, transport: 'cookie' } as const;
      authenticated = background
        ? await this.authenticator.authenticate(market, credential, { background })
        : await this.authenticator.authenticate(market, credential);
    } catch {
      return refuse(UNAVAILABLE, 'authenticator-error');
    }
    if (!authenticated.ok) return refuse(SESSION_INVALID, 'credential-rejected');
    const actor = authenticated.value;
    if (
      !isMinted(actor) ||
      actor.kind !== 'authenticated' ||
      actor.population !== population ||
      actor.marketId !== market.marketId
    ) {
      return refuse(SESSION_INVALID, 'actor-mismatch');
    }
    attachActor(request, actor);
    if (isActingAsSeller(actor)) {
      if (unsafe) {
        const open = this.reflector.get<boolean | undefined>(
          OPEN_TO_ACTING_AS,
          context.getHandler(),
        );
        if (open !== true) refuse(ACTING_AS_REFUSED, 'acting-as-changes-nothing');
      } else if (!background) {
        // A read the panel's frame makes by itself is no page the admin opened (ADR-0088).
        try {
          await this.authenticator.recordActingView(callContextOf(request), viewOf(context));
        } catch {
          refuse(UNAVAILABLE, 'acting-view-not-recorded');
        }
      }
    }
    recordSessionCsrfToken(request, csrfTokenFor(cookie.value));
    return true;
  }

  private refuse(
    request: { id?: unknown },
    response: ServerResponse,
    market: MarketContext,
    population: Population | undefined,
    readsSession: boolean,
    code: Refusal,
    reason: string,
  ): never {
    this.#logger.warn({
      msg: 'actor.refused',
      code,
      reason,
      population: population ?? null,
      marketId: market.marketId,
      correlationId: request.id ?? null,
    });
    // Only a route that reads a session clears its cookie (Hassan, Low 3): an `Authorization`
    // header sent to sign-in must not sign the browser out of the population's session.
    if (code === SESSION_INVALID && readsSession && population !== undefined) {
      response.setHeader('Set-Cookie', clearedSessionCookie(population, market.marketId));
    }
    throw new HttpException({ statusCode: STATUS[code], code }, STATUS[code]);
  }
}
