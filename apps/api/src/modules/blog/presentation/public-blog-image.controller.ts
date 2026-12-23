import { Controller, Get, Logger, Param, Res, StreamableFile } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { MarketFromPath } from '../../../platform/http/market-from-path.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ViewPublicBlogImage } from '../application/use-cases/view-public-image.use-case';
import { MEDIA_SIZES } from '../domain/media';
import { fail } from './http-answers';

const ERROR = { type: Object };

/**
 * How long a shared cache or a browser may keep a served blog picture. Short and not `immutable`,
 * as for product photos: a picture of a post that is paused or archived must leave buyers' screens
 * within minutes.
 */
export const PUBLIC_BLOG_IMAGE_MAX_AGE_SECONDS = 300;

/**
 * The buyer-facing blog picture route. No session is read and none is ever written: the actor is
 * the Market's anonymous actor and the Market is in the path (`:market`, checked like
 * `x-market-id`; an `<img>` cannot send a header). In the per-origin `public-media` rate-limit
 * class, like the other public pictures. A rendition is served only while the picture is the
 * cover or an image block of the live version of a published post of the Market; every other
 * case, whatever the reason, is the same `404 blog.media-not-found`. The bytes are the JPEG the
 * server wrote; the type is set by the server, the answer is sandboxed, never sniffed, and never
 * carries a cookie.
 */
@ApiTags('blog')
@RoutePopulation('customer')
@MarketFromPath()
@RateLimit('public-media')
@Controller('blog/public-images')
export class PublicBlogImageController {
  readonly #logger = new Logger('PublicBlogImageController');

  constructor(private readonly readImage: ViewPublicBlogImage) {}

  @Get(':market/:media/:size')
  @ApiOperation({
    summary: 'A blog picture (public)',
    description:
      'No session needed; the Market is in the path because a browser image request cannot send ' +
      `\`x-market-id\`. size is ${MEDIA_SIZES.join(' or ')}. Served only while the picture is the cover ` +
      'or an image block of the live version of a published post; a picture only in a draft, a ' +
      'version in review or a paused or archived post, and any unknown id, is 404 ' +
      'blog.media-not-found. The answer is an image/jpeg written by the server, with `nosniff`, a ' +
      'sandboxing CSP, `Cross-Origin-Resource-Policy: cross-origin` and `Cache-Control: public, ' +
      `max-age=${PUBLIC_BLOG_IMAGE_MAX_AGE_SECONDS}, s-maxage=${PUBLIC_BLOG_IMAGE_MAX_AGE_SECONDS}\` ` +
      '(no `immutable`: a post taken off must lose its pictures quickly). No cookie is ever set. ' +
      'The query string is ignored.',
  })
  @ApiParam({ name: 'market', description: 'The Market id: two capital letters' })
  @ApiParam({ name: 'media', format: 'uuid', description: 'The picture.' })
  @ApiParam({ name: 'size', enum: MEDIA_SIZES })
  @ApiOkResponse({ description: 'image/jpeg bytes' })
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.media-not-found' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'blog.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('media') media: string,
    @Param('size') size: string,
  ): Promise<StreamableFile> {
    // Set on every answer, an error too: these only restrict what the browser may do with it.
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; sandbox",
    );
    const result = await this.readImage.execute(context, { media, size });
    if (result.ok) {
      // Only a served picture is cacheable; the global `no-store` stays on every refusal.
      response.setHeader(
        'Cache-Control',
        `public, max-age=${PUBLIC_BLOG_IMAGE_MAX_AGE_SECONDS}, s-maxage=${PUBLIC_BLOG_IMAGE_MAX_AGE_SECONDS}`,
      );
      // The storefront loads the picture from another origin (a cookieless image domain).
      response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return new StreamableFile(result.value.bytes, { type: result.value.contentType });
    }
    const { error } = result;
    if (error.code === 'blog.media-not-found') throw fail(404, error.code);
    this.#logger.warn({
      msg: 'blog.public-image-refused',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    throw fail(503, 'blog.unavailable');
  }
}
