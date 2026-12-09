import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiHeader,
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
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { PreviewRegularPrices } from '../application/use-cases/preview-regular-prices.use-case';
import { closedBody, fail } from './http-answers';
import {
  RegularPricePreviewsBody,
  RegularPricePreviewsRequest,
} from './regular-price-previews.dto';
import { setRetryAfter } from './retry-after';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

/**
 * `POST /pricing/seller/regular-price-previews`: what saving each of up to 50 regular prices of
 * the seller's own Offers would do now (accepted, held, unchanged or the refusal), by the same
 * domain path as the save, writing no price, audit row or event (seller assistant phase 1, PR 4a).
 * A thin adapter: the seller comes from the session, one use case does the work through its gate
 * (`pricing.price.edit`). POST because the lines are a body; nothing is changed but the rate
 * counter, so no step-up. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('pricing')
@RoutePopulation('seller')
@Controller('pricing/seller/regular-price-previews')
export class SellerRegularPricePreviewsController {
  readonly #logger = new Logger('SellerRegularPricePreviewsController');

  constructor(private readonly previews: PreviewRegularPrices) {}

  @Post()
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Preview what saving regular prices of own Offers would do',
    description:
      'Needs pricing.price.edit and a seller who may sell; refused in an acting-as session. Each line is counted against a preview allowance per account and per seller. Writes no price, audit row or event.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: RegularPricePreviewsRequest })
  @ApiOkResponse({ type: RegularPricePreviewsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, access.seller-not-approved, pricing.acting-as-refused or request.csrf',
  })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled (Retry-After)' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async preview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<RegularPricePreviewsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const input = closedBody(request, body, ['lines']);
    if (input instanceof Error) {
      this.logOutcome(context, (input.getResponse() as { code: string }).code);
      throw input;
    }
    const result = await this.previews.execute(context, { lines: input.lines });
    this.logOutcome(context, result.ok ? 'ok' : result.error.code);
    if (result.ok) {
      return {
        lines: result.value.lines.map((line) => ({
          offerId: line.offerId,
          variantId: line.variantId,
          outcome: line.outcome,
          code: line.code,
          seriesVersion: line.seriesVersion,
        })),
      };
    }
    const error = result.error;
    if (error.code === 'validation.failed') throw fail(400, error.code, { fields: error.fields });
    if (error.code === 'pricing.acting-as-refused') throw fail(403, error.code);
    if (error.code === 'request.throttled') {
      const refusal = fail(429, error.code, { retryAfterSeconds: error.retryAfterSeconds });
      setRetryAfter(response, refusal);
      throw refusal;
    }
    const status = ACCESS_DENIED_STATUS[error.code];
    throw fail(status ?? 500, status === undefined ? 'internal' : error.code);
  }

  private logOutcome(context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: 'pricing.preview-regular-prices-route',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
