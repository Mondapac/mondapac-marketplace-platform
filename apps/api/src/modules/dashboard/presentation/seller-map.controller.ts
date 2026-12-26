import { Body, Controller, HttpCode, HttpException, Logger, Post, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { OpenMapPostcode } from '../application/use-cases/open-seller-map-postcode.use-case';
import {
  ViewSellerMapTotals,
  type SellerMapFailure,
} from '../application/use-cases/view-seller-map-totals.use-case';
import { dashboardRefusal } from './admin-dashboard.controller';
import {
  SellerMapPostcodeBody,
  sellerMapPostcodeBody,
  SellerMapPostcodeRequest,
  SellerMapTotalsBody,
  sellerMapTotalsBody,
  SellerMapTotalsRequest,
} from './seller-map.dto';
import {
  parsePostcodeRequest,
  parseTotalsRequest,
  type MapFieldRefusal,
} from './seller-map.request';

const ERROR = { type: Object };

export const invalid = (fields: readonly MapFieldRefusal[]): HttpException =>
  new HttpException({ statusCode: 400, code: 'validation.failed', details: { fields } }, 400);

export function sellerMapRefusal(error: SellerMapFailure): HttpException {
  switch (error.code) {
    case 'validation.failed':
      return invalid(error.fields);
    case 'seller-map.not-available':
      return new HttpException({ statusCode: 404, code: error.code }, 404);
    default:
      return dashboardRefusal(error);
  }
}

/**
 * The seller map of the admin panel (ADR-0074). Both reads are POSTs, because a postcode never sits in
 * a URL; they change nothing in the map, and need the CSRF token like any unsafe method. Every answer
 * is `Cache-Control: no-store`, errors included. A log line holds the outcome and the level, never a
 * postcode, a filter or a number.
 */
@ApiTags('dashboard')
@RoutePopulation('admin')
@ReadsSession()
@Controller('dashboard/admin/seller-map')
export class SellerMapController {
  readonly #logger = new Logger('SellerMapController');

  constructor(
    private readonly totals: ViewSellerMapTotals,
    private readonly postcodes: OpenMapPostcode,
  ) {}

  @Post('totals')
  @HttpCode(200)
  @ApiOperation({
    summary: 'How many sellers one level of the seller map has, by status, and what they sold',
    description:
      'The country, one region or one service area, with a row for each group one level down. Needs ' +
      '`sellers.seller.view` and `identity.seller-access.view`. Selling, Not selling and orders also ' +
      'need `ordering.order.view`; circles by postcode `sellers.business-details.view`; money ' +
      '`commission-payouts.settlement.view`. With the money key but without ' +
      '`sellers.business-details.view`, money is shown only for five or more selling sellers: smaller ' +
      'groups are `merged` into one sum, and a group merged at a level above is `withheld` here.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SellerMapTotalsRequest })
  @ApiOkResponse({ type: SellerMapTotalsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'seller-map.not-available: no map in this Market' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async getTotals(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerMapTotalsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const request = parseTotalsRequest(body);
    if (!request.ok) throw invalid(request.error);
    const result = await this.totals.execute(context, request.value);
    this.log(context, 'dashboard.seller-map-totals', result, (value) => ({ level: value.level }));
    if (!result.ok) throw sellerMapRefusal(result.error);
    return sellerMapTotalsBody(result.value);
  }

  @Post('postcode')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Open one postcode of the seller map, with the names of its sellers',
    description:
      'Needs `sellers.seller.view`, `identity.seller-access.view` and ' +
      '`sellers.business-details.view`; orders and money need their keys as in the totals. 50 sellers ' +
      'a page. Every answer writes one audit row with the postcode and the number of names; when that ' +
      'fails nothing is answered. A PO box can be opened too (`hasShape` false).',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SellerMapPostcodeRequest })
  @ApiOkResponse({ type: SellerMapPostcodeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'seller-map.not-available: no map in this Market' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async openPostcode(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerMapPostcodeBody> {
    response.setHeader('Cache-Control', 'no-store');
    const request = parsePostcodeRequest(body);
    if (!request.ok) throw invalid(request.error);
    const result = await this.postcodes.execute(context, request.value);
    this.log(context, 'dashboard.seller-map-postcode', result, () => ({}));
    if (!result.ok) throw sellerMapRefusal(result.error);
    return sellerMapPostcodeBody(result.value);
  }

  private log<T>(
    context: CallContext,
    msg: string,
    result: Result<T, SellerMapFailure>,
    extra: (value: T) => object,
  ): void {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      ...(result.ok ? extra(result.value) : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
