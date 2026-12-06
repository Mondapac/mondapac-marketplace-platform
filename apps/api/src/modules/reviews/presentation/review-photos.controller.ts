import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { MarketFromPath } from '../../../platform/http/market-from-path.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { AddReviewPhoto } from '../application/use-cases/add-review-photo.use-case';
import { ReadModerationReviewPhoto } from '../application/use-cases/read-moderation-review-photo.use-case';
import { ReadOwnReviewPhoto } from '../application/use-cases/read-own-review-photo.use-case';
import { ReadPublicReviewPhoto } from '../application/use-cases/read-public-review-photo.use-case';
import { RemoveOwnReviewPhoto } from '../application/use-cases/remove-own-review-photo.use-case';
import { RemoveReviewPhotoAsModerator } from '../application/use-cases/remove-review-photo-as-moderator.use-case';
import { PHOTO_REMOVE_REASONS, REVIEW_PHOTO_SIZES } from '../domain/review-photos';
import { closedBody, refusal } from './http-answers';
import {
  ModerationDetailBody,
  moderationDetailBody,
  OwnReviewBody,
  ownReviewBody,
} from './reviews.dto';

// The routes of photos on reviews (reviews v2 phase 6). Thin adapters over one use case each. A
// rendition is always a JPEG the server wrote, answered with `nosniff` and a sandboxing CSP, never
// sniffed. Codes and ids only in logs: never a file name or the picture.

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const SIZES = [...REVIEW_PHOTO_SIZES];

/**
 * How long a shared cache or a browser may keep a public photo: short and not `immutable`, so a
 * photo a moderator or its author takes down leaves buyers' screens within minutes.
 */
export const PUBLIC_REVIEW_PHOTO_MAX_AGE_SECONDS = 300;

export class AddReviewPhotoRequest {
  @ApiProperty({
    description:
      'The photo, standard base64: JPEG, PNG or WebP of at most 4 MiB, its longest side at least ' +
      '320 px. The site shrinks it in the browser first.',
  })
  data!: string;
}

export class RemoveReviewPhotoRequest {
  @ApiProperty({ enum: [...PHOTO_REMOVE_REASONS], description: 'Why the photo is removed.' })
  reasonCode!: string;
}

/** The body of the large upload route comes as bytes; anything else is passed on to be refused. */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

function settle<T>(
  logger: Logger,
  msg: string,
  context: CallContext,
  response: Response,
  result: Result<T, { readonly code: string } & Record<string, unknown>>,
): T {
  logger.log({
    msg,
    outcome: result.ok ? 'ok' : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (!result.ok) {
    const retry = result.error.retryAfterSeconds;
    if (typeof retry === 'number') response.setHeader('Retry-After', String(retry));
    throw refusal(result.error, context, logger);
  }
  return result.value;
}

/** The headers of every rendition answer (an error too): they only restrict the browser. */
function imageHeaders(response: Response, cache: string): void {
  response.setHeader('Cache-Control', cache);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; sandbox",
  );
}

/**
 * The author's photos: add one to their own review, take one off, read their own. The buyer comes
 * from the session, never from the request; refused in an acting-as session.
 */
@ApiTags('reviews')
@RoutePopulation('customer')
@ReadsSession()
@Controller('reviews')
export class BuyerReviewPhotosController {
  readonly #logger = new Logger('BuyerReviewPhotosController');

  constructor(
    private readonly add: AddReviewPhoto,
    private readonly remove: RemoveOwnReviewPhoto,
    private readonly read: ReadOwnReviewPhoto,
  ) {}

  @Post('products/:id/photos')
  @HttpCode(201)
  @ApiOperation({
    summary: "Add a photo to the buyer's own review",
    description:
      'One photo per request, up to the Market number (1 to 3), inside the edit window, while the ' +
      'Market has photos on. The photo is scanned for malware, decoded and written again as JPEG ' +
      'with no metadata (location included); the upload is never kept. The review is then held ' +
      'for a moderator: nobody else sees it, or the photo, until it is published again.',
  })
  @ApiHeader(CSRF)
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'The review (its own id, as GET reviews/me shows it).',
  })
  @ApiBody({ type: AddReviewPhotoRequest })
  @ApiCreatedResponse({ type: OwnReviewBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'reviews.disabled, reviews.photos-disabled or reviews.not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description: 'reviews.not-editable, reviews.edit-window-closed or reviews.photo-limit',
  })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'file.too-large' })
  @ApiUnsupportedMediaTypeResponse({
    ...ERROR,
    description: 'Not application/json (request.body-unsupported), or file.unsupported-type',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'file.too-small, file.too-many-pixels, file.unreadable or file.infected',
  })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'reviews.rate-limited' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'reviews.unavailable (with Retry-After when busy) or file.scan-unavailable',
  })
  async addPhoto(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const json = jsonOf(body);
    const invalid = closedBody(request, json, ['data']);
    if (invalid !== null) throw invalid;
    const result = await this.add.execute(context, { reviewId: id, body: json });
    return ownReviewBody(
      settle(this.#logger, 'reviews.add-review-photo-route', context, response, result),
    );
  }

  @Delete('products/:id/photos/:photoId')
  @HttpCode(200)
  @ApiOperation({
    summary: "Take a photo off the buyer's own review",
    description:
      'At any time, in any status of the review but deleted, also while the Market is read-only. ' +
      'The photo is never served again and its files are deleted shortly after.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid', description: 'The review.' })
  @ApiParam({ name: 'photoId', format: 'uuid', description: 'The photo (its public id).' })
  @ApiOkResponse({ type: OwnReviewBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled or reviews.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async removePhoto(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Param('photoId') photoId: string,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.remove.execute(context, { reviewId: id, photoId });
    return ownReviewBody(
      settle(this.#logger, 'reviews.remove-own-review-photo-route', context, response, result),
    );
  }

  @Get('me/photos/:photoId/:size')
  @ApiOperation({
    summary: "One rendition of the buyer's own photo",
    description:
      'The author sees their photos in every status of the review (a held one too). Any other ' +
      'photo is 404 reviews.not-found. An image/jpeg written by the server.',
  })
  @ApiParam({ name: 'photoId', format: 'uuid' })
  @ApiParam({ name: 'size', enum: SIZES })
  @ApiOkResponse({ description: 'image/jpeg bytes' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled or reviews.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async ownPhoto(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('photoId') photoId: string,
    @Param('size') size: string,
  ): Promise<StreamableFile> {
    imageHeaders(response, 'private, no-store');
    const result = await this.read.execute(context, { photoId, size });
    const value = settle(
      this.#logger,
      'reviews.read-own-review-photo-route',
      context,
      response,
      result,
    );
    return new StreamableFile(value.bytes, { type: value.contentType });
  }
}

/**
 * The buyer-facing photo route (like catalog's public images): no session is read and none is
 * ever written; the Market is in the path because an `<img>` cannot send `x-market-id`. In the
 * `public-media` rate-limit class, so a page of photos cannot trip the default limit.
 */
@ApiTags('reviews')
@RoutePopulation('customer')
@MarketFromPath()
@RateLimit('public-media')
@Controller('reviews/public-photos')
export class PublicReviewPhotosController {
  readonly #logger = new Logger('PublicReviewPhotosController');

  constructor(private readonly read: ReadPublicReviewPhoto) {}

  @Get(':market/:photoId/:size')
  @ApiOperation({
    summary: 'One rendition of a photo of a published review (public)',
    description:
      'No session needed. Served only while the Market shows photos, for an active photo of a ' +
      'published review; any other case is 404 reviews.not-found (reviews.disabled while reviews ' +
      'are off). An image/jpeg written by the server, with `nosniff`, a sandboxing CSP, ' +
      '`Cross-Origin-Resource-Policy: cross-origin` and `Cache-Control: public, max-age=300` ' +
      '(no `immutable`: a takedown must take effect quickly). No cookie is ever set.',
  })
  @ApiParam({ name: 'market', description: 'The Market id: two capital letters' })
  @ApiParam({ name: 'photoId', format: 'uuid' })
  @ApiParam({ name: 'size', enum: SIZES })
  @ApiOkResponse({ description: 'image/jpeg bytes' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled or reviews.not-found' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async publicPhoto(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('photoId') photoId: string,
    @Param('size') size: string,
  ): Promise<StreamableFile> {
    // The global `no-store` stays on every refusal; only a served photo is cacheable.
    imageHeaders(response, 'no-store');
    const result = await this.read.execute(context, { photoId, size });
    const value = settle(
      this.#logger,
      'reviews.read-public-review-photo-route',
      context,
      response,
      result,
    );
    response.setHeader(
      'Cache-Control',
      `public, max-age=${PUBLIC_REVIEW_PHOTO_MAX_AGE_SECONDS}, s-maxage=${PUBLIC_REVIEW_PHOTO_MAX_AGE_SECONDS}`,
    );
    // The storefront loads the photo from the API's origin (a cookieless image domain).
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(value.bytes, { type: value.contentType });
  }
}

/** The moderators' photo routes: read any active photo, take one off a review. */
@ApiTags('reviews')
@RoutePopulation('admin')
@ReadsSession()
@Controller('reviews/admin/moderation')
export class AdminReviewPhotosController {
  readonly #logger = new Logger('AdminReviewPhotosController');

  constructor(
    private readonly read: ReadModerationReviewPhoto,
    private readonly remove: RemoveReviewPhotoAsModerator,
  ) {}

  @Get('photos/:photoId/:size')
  @ApiOperation({
    summary: 'One rendition of a photo of a review (admin)',
    description:
      'Needs reviews.moderation.queue. Any active photo of the Market, whatever the status of its ' +
      'review. An image/jpeg written by the server.',
  })
  @ApiParam({ name: 'photoId', format: 'uuid' })
  @ApiParam({ name: 'size', enum: SIZES })
  @ApiOkResponse({ description: 'image/jpeg bytes' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async photo(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('photoId') photoId: string,
    @Param('size') size: string,
  ): Promise<StreamableFile> {
    imageHeaders(response, 'private, no-store');
    const result = await this.read.execute(context, { photoId, size });
    const value = settle(
      this.#logger,
      'reviews.read-moderation-review-photo-route',
      context,
      response,
      result,
    );
    return new StreamableFile(value.bytes, { type: value.contentType });
  }

  @Post(':reviewId/photos/:photoId/remove')
  @HttpCode(200)
  @RequiresStepUp('reviews.review.moderate')
  @ApiOperation({
    summary: 'Take one photo off a review (admin)',
    description:
      'Needs reviews.moderation.moderate. The review keeps its status and its other photos. ' +
      `Reasons: ${PHOTO_REMOVE_REASONS.join(', ')}. Needs a fresh two-step proof of this admin ` +
      'for reviews.review.moderate (`POST identity/admin/step-up/verify`); without it 403 ' +
      'second-factor.required with details.actionKey. Audited with codes only.',
  })
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiParam({ name: 'photoId', format: 'uuid', description: 'The photo (its public id).' })
  @ApiHeader(CSRF)
  @ApiBody({ type: RemoveReviewPhotoRequest })
  @ApiOkResponse({ type: ModerationDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
      'second-factor.enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.not-found' })
  async removePhoto(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('reviewId') reviewId: string,
    @Param('photoId') photoId: string,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['reasonCode']);
    if (invalid !== null) throw invalid;
    const { reasonCode } = requestBody as { reasonCode?: unknown };
    const result = await this.remove.execute(context, { reviewId, photoId, reasonCode });
    return moderationDetailBody(
      settle(this.#logger, 'reviews.remove-review-photo-route', context, response, result),
    );
  }
}
