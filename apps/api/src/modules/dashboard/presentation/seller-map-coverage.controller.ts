import {
  applyDecorators,
  Body,
  Controller,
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
import {
  ExportMapPostcodes,
  type ExportMapPostcodesFailure,
} from '../application/use-cases/export-map-postcodes.use-case';
import { ListMapPostcodes } from '../application/use-cases/list-map-postcodes.use-case';
import { ViewSellerMapCoverage } from '../application/use-cases/view-seller-map-coverage.use-case';
import {
  MapPostcodeExportRequest,
  MapPostcodeListBody,
  mapPostcodeListBody,
  MapPostcodeListRequest,
  SellerMapCoverageAnswerBody,
  sellerMapCoverageBody,
  SellerMapCoverageRequest,
} from './seller-map-coverage.dto';
import { invalid, sellerMapRefusal } from './seller-map.controller';
import {
  parseCoverageRequest,
  parsePostcodeExportRequest,
  parsePostcodeListRequest,
} from './seller-map.request';

const ERROR = { type: Object };

const ApiMapPostcodes = () =>
  applyDecorators(
    HttpCode(200),
    ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' }),
    ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' }),
    ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' }),
    ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' }),
    ApiNotFoundResponse({
      ...ERROR,
      description: 'seller-map.not-available: no map in this Market',
    }),
    ApiServiceUnavailableResponse({
      ...ERROR,
      description: 'access.unavailable, also when the sellers or their products cannot be read',
    }),
  );

function refusal(error: ExportMapPostcodesFailure): HttpException {
  if (error.code !== 'batch.too-large') return sellerMapRefusal(error);
  const { code, ...details } = error;
  return new HttpException({ statusCode: 413, code, details }, 413);
}

/**
 * The Coverage view of the seller map and the list of postcodes behind "Show all" (seller map PR 6,
 * ADR-0074). POSTs, so that a postcode and a search never sit in a URL; every answer is `no-store`,
 * and a log line holds the outcome only.
 */
@ApiTags('dashboard')
@RoutePopulation('admin')
@ReadsSession()
@Controller('dashboard/admin/seller-map')
export class SellerMapCoverageController {
  readonly #logger = new Logger('SellerMapCoverageController');

  constructor(
    private readonly coverage: ViewSellerMapCoverage,
    private readonly postcodes: ListMapPostcodes,
    private readonly file: ExportMapPostcodes,
  ) {}

  @Post('coverage')
  @ApiOperation({
    summary: 'How far each postcode of a service area is from the nearest seller, now',
    description:
      'Counts approved sellers with an active product, of one business activity or of any, in the area ' +
      'or outside it. Needs `sellers.seller.view`, `identity.seller-access.view`, ' +
      '`sellers.business-details.view` and `catalog.product.view`. Names no seller.',
  })
  @ApiBody({ type: SellerMapCoverageRequest })
  @ApiOkResponse({ type: SellerMapCoverageAnswerBody })
  @ApiMapPostcodes()
  async getCoverage(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerMapCoverageAnswerBody> {
    response.setHeader('Cache-Control', 'no-store');
    const request = parseCoverageRequest(body);
    if (!request.ok) throw invalid(request.error);
    const result = await this.coverage.execute(context, request.value);
    this.log(context, 'dashboard.seller-map-coverage', result.ok ? 'ok' : result.error.code);
    if (!result.ok) throw refusal(result.error);
    return sellerMapCoverageBody(result.value);
  }

  @Post('postcodes/list')
  @ApiOperation({
    summary: 'The postcodes of a service area with their distance and sales, page by page',
    description:
      'Needs `sellers.seller.view`, `identity.seller-access.view` and ' +
      '`sellers.business-details.view`. The distance, and every view, filter or sort by it, also needs ' +
      '`catalog.product.view`; the sales `commission-payouts.settlement.view`; `selling` ' +
      '`ordering.order.view`. The business activity changes the distance only.',
  })
  @ApiBody({ type: MapPostcodeListRequest })
  @ApiOkResponse({ type: MapPostcodeListBody })
  @ApiMapPostcodes()
  async listPostcodes(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MapPostcodeListBody> {
    response.setHeader('Cache-Control', 'no-store');
    const request = parsePostcodeListRequest(body);
    if (!request.ok) throw invalid(request.error);
    const result = await this.postcodes.execute(context, request.value);
    this.log(context, 'dashboard.seller-map-postcodes', result.ok ? 'listed' : result.error.code);
    if (!result.ok) throw refusal(result.error);
    return mapPostcodeListBody(result.value);
  }

  @Post('postcodes/export')
  @ApiOperation({
    summary: 'The file of the postcodes: postcode, council and distance',
    description:
      'The rows of the list, or those of them named in `ids`. Never a store name or an amount. Needs ' +
      'the keys of `coverage`.',
  })
  @ApiBody({ type: MapPostcodeExportRequest })
  @ApiOkResponse({ description: 'postcode-coverage-<date>.csv or .xlsx, as an attachment' })
  @ApiPayloadTooLargeResponse({
    ...ERROR,
    description: 'batch.too-large (details.max, details.total)',
  })
  @ApiMapPostcodes()
  async exportPostcodes(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const request = parsePostcodeExportRequest(body);
    if (!request.ok) throw invalid(request.error);
    const result = await this.file.execute(context, request.value);
    const msg = 'dashboard.seller-map-postcodes-export';
    this.log(context, msg, result.ok ? 'export' : result.error.code);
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
      this.log(context, msg, 'stream-failed');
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
