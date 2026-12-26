import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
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
import { OwnProductImageDelete } from '../application/use-cases/own-product-image-delete.use-case';
import { OwnProductImageList } from '../application/use-cases/own-product-image-list.use-case';
import { OwnProductImageRead } from '../application/use-cases/own-product-image-read.use-case';
import { OwnProductImageRemoveBackground } from '../application/use-cases/own-product-image-remove-background.use-case';
import { OwnProductImageStudioChoice } from '../application/use-cases/own-product-image-studio-choice.use-case';
import { OwnProductImageUpload } from '../application/use-cases/own-product-image-upload.use-case';
import { closedBody, optionalClosedBody, refusalWith, type Refusal } from './http-answers';
import { OWN_PRODUCT_STATUS } from './own-product.controller';
import { ApiErrorBody } from './platform-product.dto';

/** The status of each refusal of the photo routes, on top of the seller product table. */
export const PRODUCT_IMAGE_STATUS: Readonly<Record<string, number>> = Object.freeze({
  ...OWN_PRODUCT_STATUS,
  'image.not-found': 404,
  'image.in-use': 409,
  'image.limit-reached': 409,
  'file.too-large': 413,
  'file.unsupported-type': 415,
  'file.too-many-pixels': 422,
  'file.too-small': 422,
  'file.unreadable': 422,
  // Remove background (photo studio phase 2d).
  'cutout.unavailable': 409,
  'cutout.plan-off': 409,
  'cutout.already-removed': 409,
  'cutout.in-progress': 409,
  'cutout.monthly-limit': 409,
  'cutout.daily-cap': 429,
  'cutout.retry-later': 429,
  // An admin forced the photo's Original (photo studio 3c).
  'image.original-forced': 409,
});

function refusal(error: Refusal, response: Response, context?: CallContext): HttpException {
  return refusalWith(
    PRODUCT_IMAGE_STATUS,
    error,
    response,
    context,
    'catalog.product-image-unmapped-refusal',
  );
}

/**
 * The upload arrives as bytes (its body parser takes a larger limit than the JSON one); anything
 * that is not a JSON object stays as it is and `closedBody` refuses it.
 */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

export class ProductImageUploadRequest {
  @ApiProperty({
    description:
      'The photo as standard base64 text: JPEG, PNG or WebP, at most 4 MiB of bytes. The panel ' +
      'shrinks it before sending. The type is read from the content.',
  })
  data!: string;
}

export class ProductImageView {
  @ApiProperty() imageId!: string;
  @ApiProperty() width!: number;
  @ApiProperty() height!: number;
  @ApiProperty() createdAt!: string;
  @ApiProperty({
    description:
      'What the photo studio did: `state` is none | processing | studio | original-used | unavailable; ' +
      '`choice` is studio | original (what the shop shows); `flags` are quality warnings; ' +
      '`background` is removed | requested | kept (background removal, phase 2d).',
  })
  studio!: { state: string; choice: string; flags: readonly string[]; background: string };
}

export class ProductImageStudioChoiceRequest {
  @ApiProperty({ enum: ['studio', 'original'], description: 'The version the shop shows.' })
  choice!: 'studio' | 'original';
}

export class ProductImageRemoveBackgroundAnswer {
  @ApiProperty({ enum: ['requested'], description: 'The request is queued for the photo worker.' })
  background!: 'requested';
}

export class ProductImageList {
  @ApiProperty({ type: [ProductImageView] }) images!: ProductImageView[];
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

/**
 * Photos of a seller's own products (catalog design 10, simplified path). JSON in, JPEG out: the
 * panel sends a base64 photo, the server decodes and rewrites it, and serves only the files it
 * wrote (`image/jpeg`, `nosniff`, `no-store`, a sandboxing CSP). Thin adapters over one use case
 * each.
 */
@ApiTags('catalog')
@RoutePopulation('seller')
@Controller('catalog/seller/products/:productId/images')
export class ProductImageController {
  readonly #logger = new Logger('ProductImageController');

  constructor(
    private readonly uploadImage: OwnProductImageUpload,
    private readonly listImages: OwnProductImageList,
    private readonly readImage: OwnProductImageRead,
    private readonly deleteImage: OwnProductImageDelete,
    private readonly chooseVersion: OwnProductImageStudioChoice,
    private readonly removeBackground: OwnProductImageRemoveBackground,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the photos of an own product',
    description: 'Needs catalog.own-product.view. Oldest first; at most 8.',
  })
  @ApiOkResponse({ type: ProductImageList })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
  ): Promise<ProductImageList> {
    const result = await this.listImages.execute(context, { productId });
    const outcome = result.ok
      ? ({ images: [...result.value] } as ProductImageList)
      : refusal(result.error, response, context);
    return this.settle('catalog.own-product-images-list', context, outcome);
  }

  @Post()
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Add a photo to an own product',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. Decodes the photo and stores ' +
      'three metadata-free JPEG renditions; the upload itself is not kept. The photo joins a ' +
      'revision only when its id is in the draft (imageIds) and the draft is submitted; every ' +
      'revision that adds a photo goes to review.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ProductImageUploadRequest })
  @ApiCreatedResponse({ type: ProductImageView })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied, request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'image.limit-reached' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'file.too-large' })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'file.too-many-pixels, file.too-small or file.unreadable',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'file.unsupported-type' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async upload(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Body() body: unknown,
  ): Promise<ProductImageView> {
    const input = closedBody(request, jsonOf(body), ['data']);
    let outcome: ProductImageView | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.uploadImage.execute(context, { productId, data: input.data });
      outcome = result.ok ? result.value : refusal(result.error, response, context);
    }
    return this.settle('catalog.own-product-image-upload', context, outcome);
  }

  @Get(':imageId/:size')
  @ReadsSession()
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', 'sandbox')
  @ApiOperation({
    summary: 'Read one rendition of a photo',
    description:
      'Needs catalog.own-product.view. `size` is thumb, medium or large; with `?version=studio` the ' +
      'studio version (thumb, card, medium or large). The answer is an image/jpeg written by the server.',
  })
  @ApiOkResponse({ description: 'image/jpeg bytes' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'image.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Param('imageId') imageId: string,
    @Param('size') size: string,
    @Query('version') version?: string,
  ): Promise<StreamableFile> {
    const result = await this.readImage.execute(context, { productId, imageId, size, version });
    const outcome = result.ok
      ? new StreamableFile(result.value.bytes, { type: result.value.contentType })
      : refusal(result.error, response, context);
    return this.settle('catalog.own-product-image-read', context, outcome);
  }

  @Put(':imageId/studio-choice')
  @ReadsSession()
  @ApiOperation({
    summary: 'Choose which version of a photo the shop shows',
    description:
      'Needs catalog.own-product.edit. `choice` is `studio` (the default) or `original`. Changes only ' +
      'which of the two files made from the reviewed upload is served; nothing is re-reviewed. ' +
      'When Mondapac forced the Original (`studio.originalForced`), `studio` is image.original-forced.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ProductImageStudioChoiceRequest })
  @ApiOkResponse({ type: ProductImageStudioChoiceRequest })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied, request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'image.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'image.original-forced' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async choose(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Param('imageId') imageId: string,
    @Body() body: unknown,
  ): Promise<ProductImageStudioChoiceRequest> {
    const input = closedBody(request, jsonOf(body), ['choice']);
    let outcome: ProductImageStudioChoiceRequest | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.chooseVersion.execute(context, {
        productId,
        imageId,
        choice: input.choice,
      });
      outcome = result.ok ? result.value : refusal(result.error, response, context);
    }
    return this.settle('catalog.own-product-image-studio-choice', context, outcome);
  }

  @Post(':imageId/remove-background')
  @HttpCode(202)
  @ReadsSession()
  @ApiOperation({
    summary: 'Ask for the background removal of a photo',
    description:
      'Needs catalog.own-product.edit (approved seller). Queues the photo for the photo worker, which ' +
      'removes its background under the Market switch, the daily cap and the monthly quota of the ' +
      "seller's membership (catalog.photo-studio). The photo counts once, when its cutout starts, " +
      'even if that run fails. No body.',
  })
  @ApiHeader(CSRF)
  @ApiAcceptedResponse({ type: ProductImageRemoveBackgroundAnswer })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied, request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'image.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'cutout.unavailable, cutout.plan-off, cutout.already-removed, cutout.in-progress, cutout.monthly-limit',
  })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description:
      "cutout.daily-cap (the Market's 24-hour cap), cutout.retry-later (half the daily cap, at most 100, requests a seller in " +
      '24 hours, or a photo counted before asked again within 24 hours)',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async requestRemoveBackground(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Param('imageId') imageId: string,
    @Body() body: unknown,
  ): Promise<ProductImageRemoveBackgroundAnswer> {
    // No body, an empty body or `{}`: nothing else is accepted.
    const empty = body === undefined || (Buffer.isBuffer(body) && body.length === 0);
    const input = optionalClosedBody(request, empty ? {} : jsonOf(body), []);
    let outcome: ProductImageRemoveBackgroundAnswer | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.removeBackground.execute(context, { productId, imageId });
      outcome = result.ok ? result.value : refusal(result.error, response, context);
    }
    return this.settle('catalog.own-product-image-remove-background', context, outcome);
  }

  @Delete(':imageId')
  @ReadsSession()
  @ApiOperation({
    summary: 'Delete a photo of an own product',
    description:
      'Needs catalog.own-product.edit. A photo that a revision holds stays (image.in-use).',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ description: '{ deleted: true }' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'image.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'image.in-use' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async remove(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Param('imageId') imageId: string,
  ): Promise<{ deleted: true }> {
    const result = await this.deleteImage.execute(context, { productId, imageId });
    const outcome = result.ok ? result.value : refusal(result.error, response, context);
    return this.settle('catalog.own-product-image-delete', context, outcome);
  }

  private settle<T extends object>(
    msg: string,
    context: CallContext,
    outcome: T | HttpException,
  ): T {
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg,
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
