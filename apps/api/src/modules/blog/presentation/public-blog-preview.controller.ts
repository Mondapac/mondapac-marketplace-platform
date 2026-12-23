import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { MarketFromPath } from '../../../platform/http/market-from-path.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { RedeemBlogPostPreview } from '../application/use-cases/redeem-post-preview.use-case';
import { ViewBlogPreviewImage } from '../application/use-cases/view-preview-image.use-case';
import { MEDIA_SIZES } from '../domain/media';
import { closedBody, fail, plain } from './http-answers';

const ERROR = { type: Object };

/**
 * The buyer site's read of a post preview (blog upgrade PR 4.5): the site's preview route sends
 * the one-time token an admin's Preview tab opened it with, and draws what this answers. No
 * session (the Market's anonymous actor): the token is the only credential and is spent by this
 * read. The token is in the body, never in a URL; `no-store`.
 */
@ApiTags('blog')
@RoutePopulation('customer')
@Controller('blog')
export class PublicBlogPreviewController {
  readonly #logger = new Logger('PublicBlogPreviewController');

  constructor(private readonly redeem: RedeemBlogPostPreview) {}

  @Post('post-preview')
  // Anonymous and it writes (the token is spent): its own per-client limit, as the page preview.
  @RateLimit('public-showcases')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Spend a post preview link and read its version (buyer site server)',
    description:
      'Body: `{ token, locale? }`, the one-time token of an admin post preview. Answers the ' +
      'version in the public post shape (`post`, as `GET blog/posts/:slug` answers it), its state ' +
      'and number, and `images` ({ previewId, key, until }) for the preview picture route. A ' +
      'malformed, unknown, spent or expired token, or one whose admin no longer holds the session ' +
      'and the permission, is 404 blog.preview-invalid, all alike; the token is spent by the first ' +
      'read.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: { token: { type: 'string' }, locale: { type: 'string' } },
    },
  })
  @ApiOkResponse({ schema: { type: 'object' } })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.preview-invalid' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'blog.unavailable' })
  async read(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    const invalid = closedBody(request, body, ['token', 'locale']);
    if (invalid !== null) throw invalid;
    const input = body as { token?: unknown; locale?: unknown };
    const result = await this.redeem.execute(context, {
      token: input.token,
      locale: input.locale,
    });
    this.#logger.log({
      msg: 'blog.post-preview-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      if (result.error.code === 'blog.preview-invalid') throw fail(404, result.error.code);
      if (result.error.code === 'blog.unavailable') throw fail(503, result.error.code);
      throw fail(403, result.error.code);
    }
    return plain(result.value);
  }
}

/**
 * The pictures of a previewed version (blog upgrade PR 4.5). No session is read: the Market is in
 * the path (an `<img>` cannot send a header) and the credential is the picture key that the spend
 * of the preview link minted, in the query (the API logs paths only, never a query). A picture is
 * served only while the key is the link's own, within the hour after the spend, and only when it
 * is the cover or an image block of the previewed version; everything else is the same 404
 * blog.media-not-found. Never cached anywhere.
 */
@ApiTags('blog')
@RoutePopulation('customer')
@MarketFromPath()
@RateLimit('public-media')
@Controller('blog/preview-images')
export class PublicBlogPreviewImageController {
  readonly #logger = new Logger('PublicBlogPreviewImageController');

  constructor(private readonly readImage: ViewBlogPreviewImage) {}

  @Get(':market/:preview/:media/:size')
  @ApiOperation({
    summary: 'A picture of a previewed post version (buyer site preview)',
    description:
      `No session needed. size is ${MEDIA_SIZES.join(' or ')}; key is the picture key of the spent ` +
      'preview link. Served only for the pictures of that version, for an hour after the spend; ' +
      'anything else is 404 blog.media-not-found. image/jpeg with `nosniff`, a sandboxing CSP, ' +
      '`Cross-Origin-Resource-Policy: cross-origin`, `Referrer-Policy: no-referrer` and ' +
      '`Cache-Control: private, no-store`.',
  })
  @ApiParam({ name: 'market', description: 'The Market id' })
  @ApiParam({ name: 'preview', format: 'uuid', description: 'The preview link.' })
  @ApiParam({ name: 'media', format: 'uuid', description: 'The picture.' })
  @ApiParam({ name: 'size', enum: MEDIA_SIZES })
  @ApiQuery({ name: 'key', description: 'The picture key of the spent link (mbi1_...)' })
  @ApiOkResponse({ description: 'image/jpeg bytes' })
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.media-not-found' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'blog.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('preview') preview: string,
    @Param('media') media: string,
    @Param('size') size: string,
    @Query('key') key: unknown,
  ): Promise<StreamableFile> {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; sandbox",
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    const result = await this.readImage.execute(context, { preview, key, media, size });
    if (result.ok) {
      // The buyer site loads the picture from another origin.
      response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return new StreamableFile(result.value.bytes, { type: result.value.contentType });
    }
    const { error } = result;
    if (error.code === 'blog.media-not-found') throw fail(404, error.code);
    this.#logger.warn({
      msg: 'blog.preview-image-refused',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    throw fail(503, 'blog.unavailable');
  }
}
