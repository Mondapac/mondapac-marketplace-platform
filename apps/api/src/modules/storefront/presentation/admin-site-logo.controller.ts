import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProperty,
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
import { SaveStorefrontLogo } from '../application/use-cases/save-site-logo.use-case';
import { UploadStorefrontLogoImage } from '../application/use-cases/upload-site-logo-image.use-case';
import { ViewStorefrontLogoPicture } from '../application/use-cases/view-site-logo-picture.use-case';
import { ViewStorefrontLogo } from '../application/use-cases/view-site-logo.use-case';
import { closedBody, fail, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

class LogoSizesBody {
  @ApiProperty({ description: 'Path of the PNG (the fallback).' }) png!: string;
  @ApiProperty({ description: 'Path of the WebP.' }) webp!: string;
  @ApiProperty({ description: 'Path of the AVIF.' }) avif!: string;
}

export class LogoPictureBody {
  @ApiProperty({ format: 'uuid' }) imageId!: string;
  @ApiProperty({ description: 'Pixel width of the larger size.' }) width!: number;
  @ApiProperty({ description: 'Pixel height of the larger size.' }) height!: number;
  @ApiProperty({
    description: 'Per size (h40, h80 for main and footer; m32, m64 for the mark): the paths.',
    type: 'object',
    additionalProperties: { type: 'object' },
  })
  sizes!: Record<string, LogoSizesBody>;
}

export class SiteLogoBody {
  @ApiProperty({ description: '0 before the first save; send it back as `expectedVersion`.' })
  version!: number;
  @ApiProperty({ type: LogoPictureBody, nullable: true }) main!: LogoPictureBody | null;
  @ApiProperty({ type: LogoPictureBody, nullable: true }) mark!: LogoPictureBody | null;
  @ApiProperty({ type: LogoPictureBody, nullable: true }) footer!: LogoPictureBody | null;
  @ApiProperty() footerEnabled!: boolean;
  @ApiProperty({ nullable: true, type: String }) altText!: string | null;
}

export class SaveSiteLogoRequest {
  @ApiProperty() expectedVersion!: number;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) mainImageId!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) markImageId!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) footerImageId!: string | null;
  @ApiProperty() footerEnabled!: boolean;
  @ApiProperty({ nullable: true, type: String, description: 'At most 125 characters.' })
  altText!: string | null;
}

export class UploadLogoImageRequest {
  @ApiProperty({ enum: ['main', 'mark', 'footer'] }) slot!: string;
  @ApiProperty({
    description: 'The picture, base64 (PNG, WebP or JPEG, at most 2 MiB, at least 120 px tall).',
  })
  image!: string;
}

export class LogoImageBody {
  @ApiProperty({ format: 'uuid', description: 'Use it as the id of its slot when saving.' })
  imageId!: string;
  @ApiProperty({ enum: ['main', 'mark', 'footer'] }) slot!: string;
  @ApiProperty() width!: number;
  @ApiProperty() height!: number;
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
 * The site logo of the buyer site (storefront settings, Logo tab), read and changed by an admin.
 * Thin adapters: each use case does its work behind its gate. Every answer is `no-store`; unsafe
 * requests carry a session cookie, so the Origin and Sec-Fetch-Site checks and the CSRF token
 * apply as on every admin route.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/appearance/logo')
export class AdminSiteLogoController {
  readonly #logger = new Logger('AdminSiteLogoController');

  constructor(
    private readonly view: ViewStorefrontLogo,
    private readonly save: SaveStorefrontLogo,
    private readonly upload: UploadStorefrontLogoImage,
    private readonly picture: ViewStorefrontLogoPicture,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The site logo settings (admin)',
    description:
      'Needs storefront.appearance.view. Version 0 is no logo (the built-in leaf icon and store name). ' +
      'Each slot names its picture with the paths of its sizes, or null.',
  })
  @ApiOkResponse({ type: SiteLogoBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async one(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, undefined);
    this.#log('storefront.view-logo-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Get('images/:imageId/:size')
  @ApiOperation({
    summary: 'One rendition of a site logo picture (admin)',
    description:
      'Needs storefront.appearance.view. The same bytes as the public picture route, for the ' +
      'preview of a picture an admin uploaded and has not saved yet. `size` is h40 or h80 (m32 ' +
      'or m64), with `.webp` or `.avif` after it for those formats. Private cache for a year.',
  })
  @ApiOkResponse({ description: 'image/png, image/webp or image/avif bytes' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async file(
    @Call() context: CallContext,
    @Param('imageId') imageId: string,
    @Param('size') size: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    const result = await this.picture.execute(context, { imageId, size });
    this.#log('storefront.view-logo-picture-route', context, result.ok ? 'ok' : result.error.code);
    if (!result.ok) {
      response.setHeader('Cache-Control', 'no-store');
      throw refusal(result.error, context, this.#logger);
    }
    response.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    return new StreamableFile(result.value.bytes, { type: result.value.contentType });
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the site logo settings (admin)',
    description:
      'Needs storefront.appearance.manage. Saves the whole state at once and buyers see it at once: ' +
      'which uploaded picture each slot shows (null: none), whether the footer has its own ' +
      'logo, and the alt text (null: the store name is read instead). A picture must be one ' +
      'uploaded for that slot. Audited. A stale `expectedVersion` is a conflict.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: SiteLogoBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'storefront.conflict (another admin saved first)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'expectedVersion',
      'mainImageId',
      'markImageId',
      'footerImageId',
      'footerEnabled',
      'altText',
    ]);
    if (invalid !== null) throw invalid;
    const result = await this.save.execute(context, requestBody);
    this.#log('storefront.save-logo-route', context, result.ok ? 'saved' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Post('images')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Upload a site logo picture (admin)',
    description:
      'Needs storefront.appearance.manage. One picture for one slot (main, mark or footer), as base64 ' +
      'JSON. It is decoded and written again as metadata-free PNG, WebP and AVIF keeping ' +
      'transparency; the upload is not kept. The answer names the picture; saving the settings ' +
      'then shows it. Nothing changes for buyers until then. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiCreatedResponse({ type: LogoImageBody })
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
    description: 'file.too-small, file.bad-shape, file.too-many-pixels or file.unreadable',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const result = await this.upload.execute(context, jsonOf(body));
    this.#log('storefront.upload-logo-image-route', context, result.ok ? 'ok' : result.error.code);
    if (!result.ok) {
      const retry = (result.error as { retryAfterSeconds?: number }).retryAfterSeconds;
      if (retry !== undefined) response.setHeader('Retry-After', String(retry));
      throw refusal(result.error, context, this.#logger);
    }
    return { ...result.value };
  }

  #log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
