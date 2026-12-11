import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Query,
  Post,
  Put,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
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
import { ProductImageAdminRead } from '../application/use-cases/product-image-admin-read.use-case';
import { ProductImageForceOriginal } from '../application/use-cases/product-image-force-original.use-case';
import { ProductImageLooksFine } from '../application/use-cases/product-image-looks-fine.use-case';
import { ProductImageStudioReprocess } from '../application/use-cases/product-image-studio-reprocess.use-case';
import { ProductImageTakeDown } from '../application/use-cases/product-image-take-down.use-case';
import { ProductRevisionImageList } from '../application/use-cases/product-revision-image-list.use-case';
import { IMAGE_TAKEDOWN_REASONS } from '../domain/events';
import { closedBody, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

/** The status of each refusal of the admin photo routes (catalog design 10.4, 10.5). */
export const PRODUCT_IMAGE_REVIEW_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'image.not-found': 404,
  'revision.not-found': 404,
  'image.no-warning': 409,
  'studio.off': 409,
  'reprocess.pending': 409,
  'access.unavailable': 503,
});

export class RevisionImageDto {
  @ApiProperty() imageId!: string;
  @ApiProperty({ minimum: 1, description: '1 is the primary photo.' }) position!: number;
  @ApiProperty({ enum: ['clean', 'taken-down'], description: 'A taken-down photo is not served.' })
  state!: string;
  @ApiProperty() width!: number;
  @ApiProperty() height!: number;
  @ApiProperty({
    description:
      'What the photo studio did (photo studio 3c): `state` is none | processing | studio | ' +
      'original-used | unavailable; `choice` is studio | original (what the shop shows); `flags` ' +
      'are quality warnings (small, blurry, dark, bright, cut-off, duplicate); `background` is ' +
      'removed | requested | kept; `originalForced: true` (present only then) when an admin ' +
      'forced the Original. Read the two versions with `?version=studio`.',
  })
  studio!: {
    state: string;
    choice: string;
    flags: readonly string[];
    background: string;
    originalForced?: true;
  };
  @ApiProperty({
    required: false,
    description:
      "Present when the same picture was checked earlier on another seller's product (photo " +
      'studio 3e): `productId`, `imageId` and `productCode` (null once that product is gone). A ' +
      'hint for the reviewer, never shown to the seller.',
  })
  copiedFrom?: { productId: string; imageId: string; productCode: string | null };
  @ApiProperty({
    required: false,
    enum: [true],
    description:
      "Present (true) when an admin marked the photo's quality warnings «Looks fine» (photo " +
      'studio 3d-2): it no longer counts in «Photo needs attention» until it is replaced.',
  })
  looksFine?: true;
}

export class RevisionImageListDto {
  @ApiProperty({ type: [RevisionImageDto] }) images!: RevisionImageDto[];
}

export class ProductImageTakeDownRequest {
  @ApiProperty({ enum: IMAGE_TAKEDOWN_REASONS, description: 'Why the photo is taken down.' })
  reasonCode!: string;
}

export class ProductImageStudioReprocessDto {
  @ApiProperty({ example: true }) queued!: true;
  @ApiProperty({ description: 'The settings version the photo is re-processed at.' })
  settingsVersion!: number;
}

export class ProductImageForceOriginalRequest {
  @ApiProperty({ description: 'true forces the Original and locks it; false lifts the lock.' })
  forced!: boolean;
}

export class ProductImageForceOriginalDto {
  @ApiProperty() forced!: boolean;
  @ApiProperty({ enum: ['studio', 'original'], description: 'The version the shop shows now.' })
  choice!: 'studio' | 'original';
}

export class ProductImageLooksFineRequest {
  @ApiProperty({ description: 'true accepts the quality warnings; false takes the mark back.' })
  looksFine!: boolean;
}

export class ProductImageLooksFineDto {
  @ApiProperty() looksFine!: boolean;
}

export class ProductImageTakenDownDto {
  @ApiProperty({ example: true }) takenDown!: true;
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

/**
 * The reviewer's side of product photos (catalog design 10.4, 10.5; slice 13): the photos of a
 * revision, a rendition of one photo, and the takedown. Renditions are served as the seller
 * route serves them: `image/jpeg` written by the server, `nosniff`, `no-store`, a sandboxing CSP.
 * Admin routes read the admin session; the takedown also needs the CSRF token and the panel's
 * origin. Thin adapters over one use case each.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@Controller('catalog/admin/products/:productId')
export class ProductImageReviewController {
  readonly #logger = new Logger('ProductImageReviewController');

  constructor(
    private readonly listImages: ProductRevisionImageList,
    private readonly readImage: ProductImageAdminRead,
    private readonly takeDown: ProductImageTakeDown,
    private readonly reprocess: ProductImageStudioReprocess,
    private readonly forceOriginal: ProductImageForceOriginal,
    private readonly looksFine: ProductImageLooksFine,
  ) {}

  @Get('revisions/:revisionId/images')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the photos of a product revision',
    description:
      'Needs catalog.product.view. In order, position 1 first. A taken-down photo is listed with ' +
      'its state but not served.',
  })
  @ApiParam({ name: 'productId', format: 'uuid' })
  @ApiParam({ name: 'revisionId', format: 'uuid' })
  @ApiOkResponse({ type: RevisionImageListDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'revision.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Param('revisionId') revisionId: string,
  ): Promise<RevisionImageListDto> {
    const result = await this.listImages.execute(context, { productId, revisionId });
    const outcome = result.ok
      ? ({ images: result.value } as RevisionImageListDto)
      : refusalWith(PRODUCT_IMAGE_REVIEW_STATUS, result.error, response, context);
    return this.settle('catalog.product-revision-image-list', context, outcome);
  }

  @Get('images/:imageId/:size')
  @ReadsSession()
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', 'sandbox')
  @ApiOperation({
    summary: 'Read one rendition of a product photo',
    description:
      'Needs catalog.product.view. `size` is thumb, medium or large; with `?version=studio` the ' +
      'studio version (thumb, card, medium or large). The answer is an ' +
      'image/jpeg written by the server. A taken-down photo answers image.not-found.',
  })
  @ApiParam({ name: 'productId', format: 'uuid' })
  @ApiParam({ name: 'imageId', format: 'uuid' })
  @ApiOkResponse({ description: 'image/jpeg bytes' })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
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
      : refusalWith(PRODUCT_IMAGE_REVIEW_STATUS, result.error, response, context);
    return this.settle('catalog.product-image-admin-read', context, outcome);
  }

  @Post('images/:imageId/take-down')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Take a product photo down',
    description:
      'Needs catalog.product.delete. The photo is never served again, its files are removed ' +
      'and it cannot join a new revision; revisions that hold it keep their row. Repeating the ' +
      'call succeeds.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'productId', format: 'uuid' })
  @ApiParam({ name: 'imageId', format: 'uuid' })
  @ApiBody({ type: ProductImageTakeDownRequest })
  @ApiOkResponse({ type: ProductImageTakenDownDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'image.not-found' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async takeDownImage(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Param('imageId') imageId: string,
    @Body() body: unknown,
  ): Promise<ProductImageTakenDownDto> {
    const input = closedBody(request, body, ['reasonCode']);
    let outcome: ProductImageTakenDownDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.takeDown.execute(context, {
        productId,
        imageId,
        reasonCode: input.reasonCode as string,
      });
      outcome = result.ok
        ? result.value
        : refusalWith(PRODUCT_IMAGE_REVIEW_STATUS, result.error, response, context);
    }
    return this.settle('catalog.product-image-take-down', context, outcome);
  }

  @Post('images/:imageId/studio-reprocess')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Re-process one product photo in the photo studio',
    description:
      'Needs catalog.product.approve (photo studio 3c). Queues a studio job of the photo at the ' +
      "Market's current settings; the shop keeps the ready studio version until the new one is " +
      "done, and the seller's choice and quota are unchanged. Audited. An empty JSON body.",
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'productId', format: 'uuid' })
  @ApiParam({ name: 'imageId', format: 'uuid' })
  @ApiOkResponse({ type: ProductImageStudioReprocessDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'image.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'studio.off, or reprocess.pending (one is already waiting or running)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async reprocessImage(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Param('imageId') imageId: string,
    @Body() body: unknown,
  ): Promise<ProductImageStudioReprocessDto> {
    const input = closedBody(request, body, []);
    let outcome: ProductImageStudioReprocessDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.reprocess.execute(context, { productId, imageId });
      outcome = result.ok
        ? result.value
        : refusalWith(PRODUCT_IMAGE_REVIEW_STATUS, result.error, response, context);
    }
    return this.settle('catalog.product-image-studio-reprocess', context, outcome);
  }

  @Put('images/:imageId/original-forced')
  @ReadsSession()
  @ApiOperation({
    summary: "Force a product photo's Original, or lift it",
    description:
      'Needs catalog.product.approve (photo studio 3c). `forced: true` makes the shop show the ' +
      'Original and locks it (the seller and the product form cannot choose the studio version); ' +
      '`false` lifts the lock and keeps the Original chosen. Audited; the same state again ' +
      'changes nothing.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'productId', format: 'uuid' })
  @ApiParam({ name: 'imageId', format: 'uuid' })
  @ApiBody({ type: ProductImageForceOriginalRequest })
  @ApiOkResponse({ type: ProductImageForceOriginalDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'image.not-found' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async forceImageOriginal(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Param('imageId') imageId: string,
    @Body() body: unknown,
  ): Promise<ProductImageForceOriginalDto> {
    const input = closedBody(request, body, ['forced']);
    let outcome: ProductImageForceOriginalDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.forceOriginal.execute(context, {
        productId,
        imageId,
        forced: input.forced,
      });
      outcome = result.ok
        ? result.value
        : refusalWith(PRODUCT_IMAGE_REVIEW_STATUS, result.error, response, context);
    }
    return this.settle('catalog.product-image-force-original', context, outcome);
  }

  @Put('images/:imageId/looks-fine')
  @ReadsSession()
  @ApiOperation({
    summary: "Mark a product photo's quality warnings «Looks fine», or take the mark back",
    description:
      'Needs catalog.product.approve (photo studio 3d-2). `looksFine: true` takes the photo out ' +
      'of the Work queue row «Photo needs attention» and the Products list filter ' +
      'photo=needs-attention until it is replaced; the warnings stay. `false` takes the mark ' +
      'back. Audited; the same state again changes nothing.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'productId', format: 'uuid' })
  @ApiParam({ name: 'imageId', format: 'uuid' })
  @ApiBody({ type: ProductImageLooksFineRequest })
  @ApiOkResponse({ type: ProductImageLooksFineDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'image.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'image.no-warning (the photo has no quality warning to accept)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async markImageLooksFine(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Param('imageId') imageId: string,
    @Body() body: unknown,
  ): Promise<ProductImageLooksFineDto> {
    const input = closedBody(request, body, ['looksFine']);
    let outcome: ProductImageLooksFineDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.looksFine.execute(context, {
        productId,
        imageId,
        looksFine: input.looksFine,
      });
      outcome = result.ok
        ? result.value
        : refusalWith(PRODUCT_IMAGE_REVIEW_STATUS, result.error, response, context);
    }
    return this.settle('catalog.product-image-looks-fine', context, outcome);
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
