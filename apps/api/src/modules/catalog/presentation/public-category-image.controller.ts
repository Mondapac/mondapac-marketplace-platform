import { Controller, Get, Logger, Param, Res, StreamableFile } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { MarketFromPath } from '../../../platform/http/market-from-path.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { RENDITION_SIZES } from '../application/ports/product-image.repository';
import { PublicCategoryImageView } from '../application/use-cases/public-category-image.use-case';
import { refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'category-image.not-found': 404,
  'access.unavailable': 503,
});

/**
 * The category picture route of the buyer site (panel-site links PR 5): one rendition of the
 * current picture of a category the site shows, for an `<img>`. No session is read; the Market is
 * in the path (an `<img>` cannot send a header). A new picture has a new id, so the answer is
 * cached for a year.
 */
@ApiTags('catalog')
@RoutePopulation('customer')
@MarketFromPath()
@RateLimit('public-media')
@Controller('catalog/category-images')
export class PublicCategoryImageController {
  readonly #logger = new Logger('PublicCategoryImageController');

  constructor(private readonly image: PublicCategoryImageView) {}

  @Get(':market/:imageId/:size')
  @ApiOperation({
    summary: 'One rendition of a category picture (public)',
    description:
      'No session needed; the Market is in the path. Only the current picture of a live category; ' +
      'any other id is 404. Always a metadata-free JPEG. `Cache-Control: public, ' +
      'max-age=31536000, immutable` (the id is the version) and `Cross-Origin-Resource-Policy: ' +
      'cross-origin`.',
  })
  @ApiParam({ name: 'market', description: 'The Market id: two capital letters' })
  @ApiParam({ name: 'imageId', description: 'A category picture id. A UUID v7.' })
  @ApiParam({ name: 'size', enum: RENDITION_SIZES })
  @ApiOkResponse({ description: 'image/jpeg bytes' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category-image.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async file(
    @Call() context: CallContext,
    @Param('imageId') imageId: string,
    @Param('size') size: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    const result = await this.image.execute(context, { imageId, size });
    this.#logger.log({
      msg: 'catalog.public-category-image',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      response.setHeader('Cache-Control', 'no-store');
      throw refusalWith(STATUS, result.error, response, context, 'catalog.category-image-unmapped');
    }
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(result.value.bytes, { type: result.value.contentType });
  }
}
