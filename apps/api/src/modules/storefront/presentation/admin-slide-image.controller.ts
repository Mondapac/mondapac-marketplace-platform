import { Body, Controller, Get, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProperty,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ListStorefrontSlideImages } from '../application/use-cases/list-slide-images.use-case';
import { UploadStorefrontSlideImage } from '../application/use-cases/upload-slide-image.use-case';
import { fail, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

export class SlideImageRequest {
  @ApiProperty({
    required: false,
    description:
      'The wide desktop picture, base64 (JPEG, PNG or WebP, at most 4 MiB). Required unless `popup` or `mobile` is sent alone.',
  })
  desktop?: string;
  @ApiProperty({
    required: false,
    nullable: true,
    description:
      'An optional separate tall picture for phones, base64 (same limits); alone, the phone picture of a picture-only popup (at least 640 x 800).',
  })
  mobile?: string | null;
  @ApiProperty({
    required: false,
    description:
      'Alone: the picture of a picture-only popup, base64 (same limits; at least 800 x 600, from square to 4:3). It is not cropped.',
  })
  popup?: string;
}

export class SlideImageBody {
  @ApiProperty({ format: 'uuid', description: 'Use it as `image.ref` of a slide.' })
  imageId!: string;
  @ApiProperty() hasMobile!: boolean;
  @ApiProperty({ description: 'It may be the picture of a picture-only popup.' })
  hasPopup!: boolean;
  @ApiProperty() width!: number;
  @ApiProperty() height!: number;
}

export class ListedSlideImageBody extends SlideImageBody {
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class SlideImageListBody {
  @ApiProperty({ type: [ListedSlideImageBody], description: 'Newest first.' })
  items!: ListedSlideImageBody[];
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Send it as `before` for the older pictures; null: there are none.',
  })
  nextBefore!: string | null;
}

/** The body of a large JSON route comes as bytes; anything else is passed on to be refused. */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The slide image library, for admins (file storage pilot F9): a list of its
 * pictures and one upload route. Thin adapters: each use case does its work behind its gate. Unsafe requests carry a session cookie, so the Origin
 * and Sec-Fetch-Site checks and the CSRF token apply as on every admin route.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/slide-images')
export class AdminSlideImageController {
  readonly #logger = new Logger('AdminSlideImageController');

  constructor(
    private readonly list: ListStorefrontSlideImages,
    private readonly upload: UploadStorefrontSlideImage,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The pictures of the slide image library, newest first (admin)',
    description:
      'Needs storefront.slide.read. At most 24 pictures of the Market in one answer; `before` (the ' +
      '`nextBefore` of an answer) reads the older ones; `shape` keeps those a picture-only popup may ' +
      'show (`popup`), that have a tall phone picture (`mobile`) or that were uploaded wide alone (`wide`). An unknown key is refused.',
  })
  @ApiQuery({ name: 'before', required: false })
  @ApiQuery({ name: 'shape', required: false, enum: ['popup', 'mobile', 'wide'] })
  @ApiOkResponse({ type: SlideImageListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async index(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SlideImageListBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, { query: request.query });
    this.#logger.log({
      msg: 'storefront.list-slide-images-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const { items, nextBefore } = result.value;
    return {
      items: items.map((item) => ({ ...item, createdAt: item.createdAt.toString() })),
      nextBefore,
    };
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Upload a slide image (admin)',
    description:
      'Needs storefront.slide.edit. A wide desktop picture and, if wanted, a separate tall mobile ' +
      'one. Each is decoded and written again as metadata-free JPEG renditions; the uploads are ' +
      'not kept. The answer names the image; a slide draft then uses it as `image.ref`. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SlideImageRequest })
  @ApiCreatedResponse({ type: SlideImageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'file.too-large' })
  @ApiUnsupportedMediaTypeResponse({
    ...ERROR,
    description: 'Not application/json, or file.unsupported-type',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'file.too-small, file.too-many-pixels or file.unreadable',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SlideImageBody> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const result = await this.upload.execute(context, jsonOf(body));
    this.#logger.log({
      msg: 'storefront.upload-slide-image-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      const retry = (result.error as { retryAfterSeconds?: number }).retryAfterSeconds;
      if (retry !== undefined) response.setHeader('Retry-After', String(retry));
      throw refusal(result.error, context, this.#logger);
    }
    return { ...result.value };
  }
}
