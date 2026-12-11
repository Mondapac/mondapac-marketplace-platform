import { Body, Controller, HttpCode, HttpException, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProperty,
  ApiPropertyOptional,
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
import {
  CHECK_PHOTO_MARK_BODY_KEYS,
  CheckPhotoMark,
  type PhotoMarkCheck,
} from '../application/use-cases/check-photo-mark.use-case';
import { closedBody, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'file.too-large': 413,
  'file.unsupported-type': 415,
  'file.too-many-pixels': 422,
  'file.unreadable': 422,
  'access.unavailable': 503,
});

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

/** The body arrives as bytes (the larger body parser); see the seller photo controller. */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

export class CheckPhotoMarkRequest {
  @ApiProperty({
    description:
      'The picture as standard base64 text, at most 4 MiB once decoded: JPEG, PNG, WebP or AVIF.',
  })
  data!: string;
}

export class PhotoMarkOwnerDto {
  @ApiProperty()
  imageId!: string;

  @ApiProperty()
  productId!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null once the product is gone.' })
  productCode!: string | null;

  @ApiProperty({ enum: ['PLATFORM', 'SELLER'], nullable: true })
  productScope!: 'PLATFORM' | 'SELLER' | null;

  @ApiProperty({ type: String, nullable: true, description: "A seller's product: its seller." })
  sellerId!: string | null;

  @ApiProperty({ enum: ['clean', 'taken-down', 'deleted'] })
  photoState!: string;

  @ApiProperty({ format: 'date-time', description: 'When the number was drawn.' })
  markedAt!: string;
}

export class PhotoMarkCheckDto {
  @ApiProperty({
    enum: ['found', 'unknown', 'none'],
    description:
      'found: the mark and its photo. unknown: a mark no photo of this Market holds. none: no ' +
      'mark at this size (never marked, resized, cropped, or another picture).',
  })
  result!: string;

  @ApiPropertyOptional({ description: 'The 32-bit mark number (found, unknown).' })
  mark?: number;

  @ApiPropertyOptional({ type: PhotoMarkOwnerDto })
  owner?: PhotoMarkOwnerDto;

  @ApiProperty({ description: 'How well the hidden votes agreed, 0 to 1.' })
  clarity!: number;

  @ApiProperty()
  width!: number;

  @ApiProperty()
  height!: number;
}

const dto = (check: PhotoMarkCheck): PhotoMarkCheckDto => ({
  result: check.result,
  ...(check.result === 'none' ? {} : { mark: check.mark }),
  ...(check.result === 'found'
    ? {
        owner: {
          imageId: check.owner.imageId,
          productId: check.owner.productId,
          productCode: check.owner.productCode,
          productScope: check.owner.productScope,
          sellerId: check.owner.sellerId,
          photoState: check.owner.photoState,
          markedAt: check.owner.markedAt.toString(),
        },
      }
    : {}),
  clarity: check.clarity,
  width: check.width,
  height: check.height,
});

/**
 * Check a photo (photo studio 3g, part 2; admin Settings › Photo studio). Thin adapter: JSON only
 * (read from the larger body as bytes), closed body, `Cache-Control: no-store`. A read: nothing is
 * stored, so no step-up and no audit.
 */
@ApiTags('catalog')
@ApiExtraModels(PhotoMarkOwnerDto)
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/photo-studio/check-photo')
export class PhotoMarkCheckController {
  readonly #logger = new Logger('PhotoMarkCheckController');

  constructor(private readonly check: CheckPhotoMark) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check a photo for the invisible mark (admin)',
    description:
      'Needs catalog.photo-cutout.manage (the Photo studio page key); refused in an acting-as ' +
      'session. Reads the invisible mark of the studio from a picture found elsewhere, at the ' +
      "picture's own size, and answers the photo, product and seller it belongs to. The file is " +
      'decoded with the upload bounds and never stored. 503 access.unavailable with Retry-After ' +
      'while another check runs.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: CheckPhotoMarkRequest })
  @ApiOkResponse({ type: PhotoMarkCheckDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'request.csrf or access.denied' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'file.too-large' })
  @ApiUnsupportedMediaTypeResponse({
    type: ApiErrorBody,
    description: 'file.unsupported-type, or not application/json',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'file.too-many-pixels or file.unreadable',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async run(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<PhotoMarkCheckDto> {
    response.setHeader('Cache-Control', 'no-store');
    const input = closedBody(request, jsonOf(body), [...CHECK_PHOTO_MARK_BODY_KEYS]);
    let outcome: PhotoMarkCheckDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.check.execute(context, { data: input.data });
      outcome = result.ok
        ? dto(result.value)
        : refusalWith(STATUS, result.error, response, context);
    }
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg: 'catalog.check-photo-mark-route',
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
