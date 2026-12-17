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
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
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
import { ChooseStorefrontSiteIcon } from '../application/use-cases/choose-site-icon.use-case';
import { ViewStorefrontSeoImagePreview } from '../application/use-cases/view-seo-image-preview.use-case';
import { UploadStorefrontSeoShareImage } from '../application/use-cases/upload-seo-share-image.use-case';
import { UploadStorefrontSiteIcon } from '../application/use-cases/upload-site-icon.use-case';
import { ViewStorefrontSiteIcon } from '../application/use-cases/view-site-icon.use-case';
import { closedBody, fail, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

export class SeoImageRequest {
  @ApiProperty({ description: 'The picture, base64 (JPEG, PNG or WebP).' })
  image!: string;
}

export class SiteIconChoiceRequest {
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    description: 'An uploaded icon, or null for none (the leaf icon).',
  })
  imageId!: string | null;
}

export class SeoImageUploadBody {
  @ApiProperty({
    format: 'uuid',
    description: 'For the share image: use it as `defaultShareImage.ref` of the SEO settings.',
  })
  imageId!: string;
  @ApiProperty() width!: number;
  @ApiProperty() height!: number;
}

export class SiteIconBody {
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    description: 'The icon in force; null while the leaf icon is shown.',
  })
  version!: string | null;
  @ApiProperty({
    type: Object,
    description: 'File name to public path (empty while there is no icon).',
  })
  files!: Record<string, string>;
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
 * The pictures of the SEO tab, for admins (SEO tab, phase 1): the default share image and the site
 * icon. Thin adapter: each use case does its work behind its gate. Unsafe requests carry a session
 * cookie, so the Origin and Sec-Fetch-Site checks and the CSRF token apply as on every admin route.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/seo-images')
export class AdminSeoImageController {
  readonly #logger = new Logger('AdminSeoImageController');

  constructor(
    private readonly uploadShare: UploadStorefrontSeoShareImage,
    private readonly uploadIcon: UploadStorefrontSiteIcon,
    private readonly chooseIcon: ChooseStorefrontSiteIcon,
    private readonly preview: ViewStorefrontSeoImagePreview,
    private readonly viewIcon: ViewStorefrontSiteIcon,
  ) {}

  @Post('share')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Upload the default share image (admin)',
    description:
      'Needs storefront.seo.edit. A JPEG, PNG or WebP of at least 1200 x 630 and at most 5 MiB, ' +
      'decoded and written again as a metadata-free 1200 x 630 JPEG; the upload is not kept. The ' +
      'answer names the image: save it as `defaultShareImage.ref` (with alt text) in the SEO ' +
      'settings. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SeoImageRequest })
  @ApiCreatedResponse({ type: SeoImageUploadBody })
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
  async postShare(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SeoImageUploadBody> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const result = await this.uploadShare.execute(context, jsonOf(body));
    this.#log('storefront.upload-seo-share-image-route', context, result);
    if (!result.ok) throw this.#refuse(result.error, context, response);
    return { ...result.value };
  }

  @Post('site-icon')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Upload the site icon (admin)',
    description:
      'Needs storefront.seo.edit. A square JPEG, PNG or WebP of at least 512 x 512 and at most 2 MiB. ' +
      'The server writes favicon.ico (16, 32, 48), PNG 48, 96, 192 and 512, the Apple touch icon ' +
      '(180, on white) and a maskable 512, all metadata-free; the upload is not kept. The new icon ' +
      'is only stored: choose it with PUT site-icon (the SEO tab does so when saved). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SeoImageRequest })
  @ApiCreatedResponse({ type: SeoImageUploadBody })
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
    description: 'file.too-small, file.not-square, file.too-many-pixels or file.unreadable',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async postSiteIcon(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SeoImageUploadBody> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const result = await this.uploadIcon.execute(context, jsonOf(body));
    this.#log('storefront.upload-site-icon-route', context, result);
    if (!result.ok) throw this.#refuse(result.error, context, response);
    return { ...result.value };
  }

  @Get('site-icon')
  @ApiOperation({
    summary: 'The site icon in force (admin)',
    description: 'Needs storefront.seo.view. `version` is null while the leaf icon is shown.',
  })
  @ApiOkResponse({ type: SiteIconBody })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async getSiteIcon(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SiteIconBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewIcon.execute(context, {});
    this.#log('storefront.view-site-icon-route', context, result);
    if (!result.ok) throw this.#refuse(result.error, context, response);
    return { version: result.value.version, files: { ...result.value.files } };
  }

  @Put('site-icon')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Choose the site icon (admin)',
    description:
      'Needs storefront.seo.edit. `{ imageId }` names an icon uploaded earlier (it takes effect on ' +
      'the buyer site now); `{ imageId: null }` removes the icon, so the leaf icon is shown again. ' +
      'The same choice again changes nothing. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SiteIconChoiceRequest })
  @ApiOkResponse({ type: SiteIconBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  async putSiteIcon(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SiteIconBody> {
    response.setHeader('Cache-Control', 'no-store');
    const bad = closedBody(request, body, ['imageId']);
    if (bad !== null) throw bad;
    const result = await this.chooseIcon.execute(context, body);
    this.#log('storefront.choose-site-icon-route', context, result);
    if (!result.ok) throw this.#refuse(result.error, context, response);
    return { version: result.value.version, files: { ...result.value.files } };
  }

  @Get(':imageId/:size')
  @ApiOperation({
    summary: 'A picture for the panel preview (admin)',
    description:
      'Needs storefront.seo.view. One stored file of an uploaded SEO image: `share`, or `icon-96`, ' +
      '`icon-192` or `icon-512` for an icon. Serves a picture before it is saved or chosen; the ' +
      'public routes only serve what is in use. `no-store`, `nosniff`, sandboxed.',
  })
  @ApiParam({ name: 'imageId', description: 'An SEO image id' })
  @ApiParam({ name: 'size', enum: ['share', 'icon-96', 'icon-192', 'icon-512'] })
  @ApiOkResponse({ description: 'image/jpeg or image/png bytes' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.seo-image-not-found' })
  async previewFile(
    @Call() context: CallContext,
    @Param('imageId') imageId: string,
    @Param('size') size: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    const result = await this.preview.execute(context, { imageId, size });
    this.#log('storefront.view-seo-image-preview-route', context, result);
    if (!result.ok) throw this.#refuse(result.error, context, response);
    return new StreamableFile(result.value.bytes, { type: result.value.contentType });
  }

  #log(
    msg: string,
    context: CallContext,
    result: { readonly ok: boolean; readonly error?: { readonly code: string } },
  ): void {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error?.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  #refuse(error: { readonly code: string }, context: CallContext, response: Response) {
    const retry = (error as { retryAfterSeconds?: number }).retryAfterSeconds;
    if (retry !== undefined) response.setHeader('Retry-After', String(retry));
    return refusal(error, context, this.#logger);
  }
}
