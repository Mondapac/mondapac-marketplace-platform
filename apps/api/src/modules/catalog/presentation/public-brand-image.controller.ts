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
import { BrandImageView } from '../application/use-cases/brand-image-view.use-case';
import { refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'brand-image.not-found': 404,
  'access.unavailable': 503,
});
const SIZES = ['l128', 'l256', 'h800', 'h1600'].flatMap((size) => [
  size,
  `${size}.webp`,
  `${size}.avif`,
]);

/**
 * The brand picture route (brands v2 phase 2): one rendition of a brand logo or header, for the
 * buyer site's `<img>` and the admin page. No session is read; the Market is in the path (an `<img>`
 * cannot send a header) although the picture is the same in every Market. The id is unguessable and
 * a new upload has a new id, so the answer is cached for a year. It serves any uploaded picture by
 * id, saved on a brand or not: a brand logo is not secret, and a picture that no brand names is
 * reachable only by whoever holds its id (the uploading admin).
 */
@ApiTags('catalog')
@RoutePopulation('customer')
@MarketFromPath()
@RateLimit('public-media')
@Controller('catalog/brand-images')
export class PublicBrandImageController {
  readonly #logger = new Logger('PublicBrandImageController');

  constructor(private readonly image: BrandImageView) {}

  @Get(':market/:imageId/:size')
  @ApiOperation({
    summary: 'One rendition of a brand picture (public)',
    description:
      'No session needed; the Market is in the path. `size` is l128 or l256 (a logo, PNG) or h800 ' +
      'or h1600 (a header, JPEG), or with `.webp` or `.avif` after it for that format. Always ' +
      'metadata-free. `Cache-Control: public, max-age=31536000, immutable` (the id is the version) ' +
      'and `Cross-Origin-Resource-Policy: cross-origin`.',
  })
  @ApiParam({ name: 'market', description: 'The Market id: two capital letters' })
  @ApiParam({ name: 'imageId', description: 'A brand picture id. A UUID v7.' })
  @ApiParam({ name: 'size', enum: SIZES })
  @ApiOkResponse({ description: 'image/png, image/jpeg, image/webp or image/avif bytes' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand-image.not-found' })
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
      msg: 'catalog.brand-image-view',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      response.setHeader('Cache-Control', 'no-store');
      throw refusalWith(STATUS, result.error, response, context, 'catalog.brand-image-unmapped');
    }
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(result.value.bytes, { type: result.value.contentType });
  }
}
