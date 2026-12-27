import { Controller, Get, HttpException, Logger, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ViewSellerRegistrationWarning } from '../application/use-cases/view-seller-registration-warning.use-case';
import {
  SellerRegistrationWarningBody,
  sellerRegistrationWarningBody,
} from './seller-registration-warning.dto';

const ERROR = { type: Object };

/**
 * The seller's own warning near the tax registration limit (tax section PR 4.2). `no-store`. The log
 * says neither an amount nor whether the seller was warned: that alone tells its turnover.
 */
@ApiTags('reporting')
@RoutePopulation('seller')
@ReadsSession()
@Controller('reporting/seller')
export class SellerRegistrationWarningController {
  readonly #logger = new Logger('SellerRegistrationWarningController');

  constructor(private readonly view: ViewSellerRegistrationWarning) {}

  @Get('registration-warning')
  @ApiOperation({
    summary: 'Whether the seller’s sales come near the limit from which it must register for tax',
    description:
      "Always the session's own seller (never an id from input); needs `ordering.seller-order.view`, " +
      'denied while the seller is not approved. Counts the last 12 months and a projection of the ' +
      "next 12, in the seller's own zone, from sales on the platform only and without tax. The " +
      'limit, the share of it that warns, refunds and the days of the projection are the law and tax ' +
      'rule `seller-registration-warning`. Information only: it closes nothing and is stored nowhere.',
  })
  @ApiOkResponse({ type: SellerRegistrationWarningBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or access.seller-not-approved' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerRegistrationWarningBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    this.#logger.log({
      msg: 'reporting.seller-registration-warning',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      const status = ACCESS_DENIED_STATUS[result.error.code];
      throw new HttpException({ statusCode: status, code: result.error.code }, status);
    }
    return sellerRegistrationWarningBody(result.value);
  }
}
