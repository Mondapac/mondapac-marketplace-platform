import { Controller, Get, Logger, Param, Res, StreamableFile } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { MarketFromPath } from '../../../platform/http/market-from-path.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ViewStorefrontSeoShareImage } from '../application/use-cases/view-seo-share-image.use-case';
import { ViewStorefrontSiteIconFile } from '../application/use-cases/view-site-icon-file.use-case';
import { refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * The buyer-facing share picture and site icon routes. No session is read: the actor is the
 * Market's anonymous actor and the Market is in the path (`:market`, checked like `x-market-id`; an
 * `<img>` or a crawler cannot send a header). The public SEO read names these paths. The share
 * picture is cached a few minutes (its id is stable until an admin picks another); an icon file
 * is cached for a day, a new icon being a new version in the path.
 */
@ApiTags('storefront')
@RoutePopulation('customer')
@MarketFromPath()
@RateLimit('public-media')
@Controller('storefront')
export class PublicSeoImageController {
  readonly #logger = new Logger('PublicSeoImageController');

  constructor(
    private readonly share: ViewStorefrontSeoShareImage,
    private readonly icon: ViewStorefrontSiteIconFile,
  ) {}

  @Get('seo-images/:market/:imageId/share')
  @ApiOperation({
    summary: 'The default share picture (public)',
    description:
      'No session needed; the Market is in the path. A metadata-free 1200 x 630 JPEG. ' +
      '`Cache-Control: public, max-age=300` and `Cross-Origin-Resource-Policy: cross-origin`.',
  })
  @ApiParam({ name: 'market', description: 'The Market id: two capital letters' })
  @ApiParam({ name: 'imageId', description: 'An SEO image id. A UUID v7.' })
  @ApiOkResponse({ description: 'image/jpeg bytes' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.seo-image-not-found' })
  async shareFile(
    @Call() context: CallContext,
    @Param('imageId') imageId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.share.execute(context, { imageId });
    return this.#answer('storefront.view-seo-share-image-route', context, result, response, 300);
  }

  @Get('site-icons/:market/:version/:file')
  @ApiOperation({
    summary: 'One site icon file (public)',
    description:
      'No session needed; the Market is in the path. `version` is the icon id from the public SEO ' +
      'read; `file` is favicon.ico, icon-48.png, icon-96.png, apple-180.png, icon-192.png, ' +
      'icon-512.png or maskable-512.png. `Cache-Control: public, max-age=86400` and ' +
      '`Cross-Origin-Resource-Policy: cross-origin`.',
  })
  @ApiParam({ name: 'market', description: 'The Market id: two capital letters' })
  @ApiParam({ name: 'version', description: 'The icon version (an SEO image id)' })
  @ApiParam({ name: 'file' })
  @ApiOkResponse({ description: 'image/png or image/x-icon bytes' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.seo-image-not-found' })
  async iconFile(
    @Call() context: CallContext,
    @Param('version') version: string,
    @Param('file') file: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.icon.execute(context, { version, file });
    return this.#answer('storefront.view-site-icon-file-route', context, result, response, 86400);
  }

  #answer(
    msg: string,
    context: CallContext,
    result:
      | {
          readonly ok: true;
          readonly value: { readonly bytes: Buffer; readonly contentType: string };
        }
      | { readonly ok: false; readonly error: { readonly code: string } },
    response: Response,
    maxAge: number,
  ) {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      response.setHeader('Cache-Control', 'no-store');
      throw refusal(result.error, context, this.#logger);
    }
    response.setHeader('Cache-Control', `public, max-age=${maxAge}`);
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(result.value.bytes, { type: result.value.contentType });
  }
}
