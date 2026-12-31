import { Body, Controller, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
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
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { OpenSellerPanel } from '../application/use-cases/open-seller-panel.use-case';
import { fail } from './customer-sign-up.controller';
import { ApiErrorBody } from './customer-sign-up.dto';
import { OpenSellerPanelRequest, SellerPanelOpened } from './seller-panel.dto';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  ...ACCESS_DENIED_STATUS,
  'reason.invalid': 400,
  'seller.unknown': 404,
  'seller-panel.not-approved': 409,
  'seller-panel.no-owner': 409,
  'seller-panel.too-many': 429,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
});

/**
 * "Login as Seller" from the admin panel (SEL-08, ADR-0088): asks for the address that opens an
 * approved seller's panel, view only. The answer's `url` carries a secret, so it is never cached and
 * never logged; the log line has the outcome only.
 */
@ApiTags('identity')
@RoutePopulation('admin')
@Controller('identity/admin')
export class AdminSellerPanelController {
  readonly #logger = new Logger('AdminSellerPanelController');

  constructor(private readonly openSellerPanel: OpenSellerPanel) {}

  @Post('sellers/:sellerId/panel')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Open an approved seller's panel to look at it (Login as Seller)",
    description:
      'Needs identity.seller-panel.open and a fresh two-step code for this seller (action ' +
      'identity.seller-panel.open, subject the seller id). View only, for 30 minutes at most and ' +
      '15 minutes without use; an earlier opening of the same admin ends. Every opening, every ' +
      'page seen and the end are in the audit log.',
  })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: OpenSellerPanelRequest })
  @ApiOkResponse({ type: SellerPanelOpened })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'reason.invalid' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'access.denied; request.csrf; second-factor.required or second-factor.enrolment-required ' +
      '(details.actionKey)',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'seller.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'seller-panel.not-approved or seller-panel.no-owner',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'seller-panel.too-many' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async open(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SellerPanelOpened> {
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const reason = (body as { readonly reason?: unknown } | null | undefined)?.reason;
    const result = await this.openSellerPanel.execute(context, { sellerId, reason });
    this.#logger.log({
      msg: 'identity.admin-open-seller-panel',
      outcome: result.ok ? result.value.code : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      const { error } = result;
      throw fail(
        STATUS[error.code] ?? 503,
        error.code,
        'actionKey' in error ? { actionKey: error.actionKey } : undefined,
      );
    }
    response.setHeader('Cache-Control', 'no-store');
    return result.value;
  }
}
