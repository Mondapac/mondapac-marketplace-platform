import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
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
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import {
  readCookie,
  sessionCookie,
  sessionCookieName,
} from '../../../platform/call-context/session-cookie';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { EnterSellerPanel } from '../application/use-cases/enter-seller-panel.use-case';
import { fail } from './customer-sign-up.controller';
import { ApiErrorBody } from './customer-sign-up.dto';
import { EnterSellerPanelRequest, SellerPanelEntered } from './seller-panel.dto';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  ...ACCESS_DENIED_STATUS,
  'handover.invalid': 401,
  'seller-session.open': 409,
});

/**
 * "Login as Seller" on the seller panel's side (SEL-08, ADR-0088): swaps the hand-over secret for an
 * acting session. It reads no session (the secret is the credential), but it looks at the seller
 * cookie the browser holds, so a real seller who is signed in is never replaced. The cookie is a
 * browser-session cookie; neither secret is in the body or a log.
 */
@ApiTags('identity')
@RoutePopulation('seller')
@Controller('identity/seller/support-session')
export class SellerSupportSessionController {
  readonly #logger = new Logger('SellerSupportSessionController');

  constructor(private readonly enterSellerPanel: EnterSellerPanel) {}

  @Post()
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({
    summary: 'Start looking at this seller panel as Mondapac support',
    description:
      'Takes the one-use secret of the address the admin panel opened, within 60 seconds, and ' +
      'sets the seller session cookie of a view-only session.',
  })
  @ApiBody({ type: EnterSellerPanelRequest })
  @ApiOkResponse({
    type: SellerPanelEntered,
    headers: { 'Set-Cookie': { description: 'The seller session cookie' } },
  })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'handover.invalid (unknown, used or too old); session.invalid',
  })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'seller-session.open: a real seller is signed in here; the secret is not spent',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'request.csrf (a refused origin)' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async enter(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SellerPanelEntered> {
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const { marketId } = context.market;
    const cookie = readCookie(request.headers.cookie, sessionCookieName('seller', marketId));
    const result = await this.enterSellerPanel.execute(context, {
      handover: (body as { readonly handover?: unknown } | null | undefined)?.handover,
      currentToken: cookie.kind === 'one' ? cookie.value : null,
    });
    this.#logger.log({
      msg: 'identity.seller-support-session',
      outcome: result.ok ? result.value.code : result.error.code,
      marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw fail(STATUS[result.error.code] ?? 503, result.error.code);
    response.setHeader('Set-Cookie', sessionCookie('seller', marketId, result.value.token, null));
    response.setHeader('Cache-Control', 'no-store');
    return { code: result.value.code };
  }
}
