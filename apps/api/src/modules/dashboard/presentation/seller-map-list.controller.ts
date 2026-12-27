import {
  applyDecorators,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { writeChunks } from '../../../platform/list-export';
import { ExportMapSellers } from '../application/use-cases/export-map-sellers.use-case';
import {
  ListMapSellers,
  type MapSellersFailure,
} from '../application/use-cases/list-map-sellers.use-case';
import { ViewMapFilters } from '../application/use-cases/view-map-filters.use-case';
import { ViewStreetMap } from '../application/use-cases/view-street-map.use-case';
import { invalid, sellerMapRefusal } from './seller-map.controller';
import {
  MapSellersRequest,
  SellerMapFiltersBody,
  sellerMapFiltersBody,
  SellerMapStreetMapBody,
  sellerMapStreetMapBody,
} from './seller-map.dto';
import { parseMapSellersRequest } from './seller-map.request';

const ERROR = { type: Object };

function refusal(error: MapSellersFailure): HttpException {
  switch (error.code) {
    case 'search.too-broad':
      return new HttpException({ statusCode: 400, code: error.code }, 400);
    case 'file.not-found':
      return new HttpException({ statusCode: 404, code: error.code }, 404);
    case 'sellers.unavailable':
      return new HttpException({ statusCode: 503, code: error.code }, 503);
    case 'batch.too-large': {
      const { code, ...details } = error;
      return new HttpException({ statusCode: 413, code, details }, 413);
    }
    default:
      return sellerMapRefusal(error);
  }
}

const ApiMapSellers = () =>
  applyDecorators(
    ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' }),
    ApiBody({ type: MapSellersRequest }),
    ApiBadRequestResponse({
      ...ERROR,
      description: 'validation.failed (details.fields) or search.too-broad',
    }),
    ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' }),
    ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' }),
    ApiServiceUnavailableResponse({
      ...ERROR,
      description:
        'sellers.unavailable or access.unavailable (also when the orders cannot be read)',
    }),
  );

/**
 * The Sellers list and its export by the filters of the seller map (seller map PR 4, ADR-0074): state,
 * service area, postcode and map status. They live here because Selling needs `reporting`, which
 * `sellers` may not import. POSTs, so that a postcode never sits in a URL; every answer is
 * `no-store`, and a log line holds the outcome only.
 */
@ApiTags('dashboard')
@RoutePopulation('admin')
@ReadsSession()
@Controller('dashboard/admin/seller-map')
export class SellerMapListController {
  readonly #logger = new Logger('SellerMapListController');

  constructor(
    private readonly filters: ViewMapFilters,
    private readonly streetMap: ViewStreetMap,
    private readonly sellers: ListMapSellers,
    private readonly file: ExportMapSellers,
  ) {}

  @Get('filters')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The seller map filters the Sellers list may offer this admin',
    description:
      'Needs `sellers.seller.view` and `identity.seller-access.view`. The names are the Market\u2019s.',
  })
  @ApiOkResponse({ type: SellerMapFiltersBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'seller-map.not-available: no map in this Market' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async getFilters(@Call() context: CallContext): Promise<SellerMapFiltersBody> {
    const result = await this.filters.execute(context, {});
    if (!result.ok) throw refusal(result.error);
    return sellerMapFiltersBody(result.value);
  }

  @Get('street-map')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The public map token and the styles of the seller map',
    description:
      'Needs `sellers.seller.view` and `identity.seller-access.view`. For the panel\u2019s server, which ' +
      'writes the page\u2019s security policy from it.',
  })
  @ApiOkResponse({ type: SellerMapStreetMapBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'seller-map.not-available: no map in this Market' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async getStreetMap(@Call() context: CallContext): Promise<SellerMapStreetMapBody> {
    const result = await this.streetMap.execute(context, {});
    if (!result.ok) throw refusal(result.error);
    return sellerMapStreetMapBody(result.value);
  }

  @Post('sellers/list')
  @HttpCode(200)
  @ApiOperation({
    summary: 'The Sellers list by the filters of the seller map',
    description:
      'One page of the view `all` of `sellers/admin/sellers/list`, with that list\u2019s own search, ' +
      'activity filter, sort and paging, of the sellers `map` keeps: only sellers on the seller map, ' +
      'by the same rules as its totals. Needs `sellers.seller.view` and ' +
      '`identity.seller-access.view`; the statuses `selling` and `not-selling` also ' +
      '`ordering.order.view`; a postcode also `sellers.business-details.view`, and each answer then ' +
      'writes one audit row. No row holds a postcode.',
  })
  @ApiMapSellers()
  @ApiOkResponse({
    description:
      'The body of `sellers/admin/sellers/list`, and `selling`: `known`, `before-first-order` (the ' +
      'Market never had a paid order, so nobody is listed) or null when the filter does not ask.',
    schema: {
      allOf: [
        { $ref: '#/components/schemas/SellerSuperListBody' },
        {
          type: 'object',
          required: ['selling'],
          properties: {
            selling: { type: 'string', nullable: true, enum: ['known', 'before-first-order'] },
          },
        },
      ],
    },
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'seller-map.not-available: no map in this Market' })
  async listSellers(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<object> {
    response.setHeader('Cache-Control', 'no-store');
    const request = parseMapSellersRequest(body);
    if (!request.ok) throw invalid(request.error);
    const result = await this.sellers.execute(context, request.value);
    this.log(context, 'dashboard.seller-map-sellers', result.ok ? 'listed' : result.error.code);
    if (!result.ok) throw refusal(result.error);
    return { ...result.value.page, selling: result.value.selling };
  }

  @Post('sellers/export')
  @HttpCode(200)
  @ApiOperation({
    summary: 'The file of the Sellers list by the filters of the seller map',
    description:
      'As `sellers/admin/sellers/export` for the sellers `map` keeps, or those of them named in ' +
      '`ids`. The same keys as the list; with a postcode one audit row holds the number of sellers in ' +
      'the file. No column holds a postcode.',
  })
  @ApiMapSellers()
  @ApiOkResponse({ description: 'sellers-<date>.csv or sellers-<date>.xlsx, as an attachment' })
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found or seller-map.not-available' })
  @ApiPayloadTooLargeResponse({
    ...ERROR,
    description: 'batch.too-large (details.max, details.total)',
  })
  async exportSellers(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const request = parseMapSellersRequest(body);
    if (!request.ok) throw invalid(request.error);
    const result = await this.file.execute(context, request.value);
    this.log(context, 'dashboard.seller-map-export', result.ok ? 'export' : result.error.code);
    if (!result.ok) throw refusal(result.error);
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.log(context, 'dashboard.seller-map-export', 'stream-failed');
      response.destroy();
    }
  }

  private log(context: CallContext, msg: string, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
