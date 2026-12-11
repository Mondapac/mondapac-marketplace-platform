import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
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
import { CUTOUT_MODES } from '../application/use-cases/set-photo-cutout.use-case';
import {
  PHOTO_STUDIO_REPROCESS_BODY_KEYS,
  STUDIO_REPROCESS_PRESS_MAX,
  StartPhotoStudioReprocess,
  type PhotoStudioReprocessStarted,
} from '../application/use-cases/start-photo-studio-reprocess.use-case';
import {
  ViewPhotoStudioReprocess,
  type PhotoStudioReprocessView,
} from '../application/use-cases/view-photo-studio-reprocess.use-case';
import { closedBody, fail, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'conflict.stale': 409,
  'studio.off': 409,
  'access.unavailable': 503,
});

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

export class PhotoStudioReprocessRequest {
  @ApiProperty({
    minimum: 1,
    description: 'The settings version the confirm dialog showed (the read answer `version`).',
  })
  expectedVersion!: number;
}

export class PhotoStudioReprocessDto {
  @ApiProperty({ description: 'Re-process all is offered only while the studio is on.' })
  studioEnabled!: boolean;

  @ApiProperty({ description: 'The settings version the photos would be processed with.' })
  version!: number;

  @ApiProperty({ description: 'Clean photos with no studio job at this version yet.' })
  waiting!: number;

  @ApiProperty({ description: 'Of them, photos uploaded before the studio (from their large).' })
  legacy!: number;

  @ApiProperty({ enum: CUTOUT_MODES })
  cutoutMode!: string;

  @ApiProperty({ description: `The most photos one press queues (${STUDIO_REPROCESS_PRESS_MAX}).` })
  pressMax!: number;

  @ApiProperty({ description: 'The rough worker time for the photos one press queues, seconds.' })
  estimateSeconds!: number;
}

export class PhotoStudioReprocessStartedDto {
  @ApiProperty()
  version!: number;

  @ApiProperty({ description: 'Jobs this press added (0 when no photo waited: no code asked).' })
  queued!: number;

  @ApiProperty()
  legacy!: number;

  @ApiProperty({ description: 'Photos still waiting after this press (press again for them).' })
  remaining!: number;
}

const viewDto = (view: PhotoStudioReprocessView): PhotoStudioReprocessDto => ({ ...view });
const startedDto = (run: PhotoStudioReprocessStarted): PhotoStudioReprocessStartedDto => ({
  ...run,
});

/**
 * Re-process all of the Market's product photos (photo studio phase 3b; admin Settings › Photo
 * studio). Thin adapters, one use case per route; JSON only, closed body, `Cache-Control:
 * no-store`. The two-step code is spent by the start itself (none when no photo waits), so the
 * route has no step-up guard.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/photo-studio/reprocess')
export class PhotoStudioReprocessController {
  readonly #logger = new Logger('PhotoStudioReprocessController');

  constructor(
    private readonly view: ViewPhotoStudioReprocess,
    private readonly start: StartPhotoStudioReprocess,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'What Re-process all would do (admin)',
    description:
      'Needs catalog.photo-cutout.manage (the Photo studio page key): whether the studio is on, ' +
      'the settings version, how many photos wait for it (and how many were uploaded before the ' +
      'studio), the cutout mode, the most one press queues and the rough worker time.',
  })
  @ApiOkResponse({ type: PhotoStudioReprocessDto })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PhotoStudioReprocessDto> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    const outcome = result.ok
      ? viewDto(result.value)
      : refusalWith(STATUS, result.error, response, context);
    return this.#settle('catalog.view-photo-studio-reprocess-route', context, outcome);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Re-process all photos (admin)',
    description:
      'Needs catalog.photo-cutout.manage (protected); refused in an acting-as session. Queues a ' +
      `studio job at the current settings version for up to ${STUDIO_REPROCESS_PRESS_MAX} ` +
      'waiting photos at the lowest queue priority; press again for the rest. Needs a fresh ' +
      'two-step proof of this admin (`POST identity/admin/step-up/verify` for ' +
      'catalog.photo-studio.reprocess; without it 403 second-factor.required with ' +
      'details.actionKey) unless no photo waits. 409 studio.off while the studio is off, ' +
      'conflict.stale when the version is no longer the one shown. One audit row per press.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PhotoStudioReprocessRequest })
  @ApiOkResponse({ type: PhotoStudioReprocessStartedDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'request.csrf, access.denied (also an acting-as session), second-factor.required or ' +
      'second-factor.enrolment-required (details.actionKey)',
  })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'conflict.stale, studio.off' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async run(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<PhotoStudioReprocessStartedDto> {
    response.setHeader('Cache-Control', 'no-store');
    const input = closedBody(request, body, [...PHOTO_STUDIO_REPROCESS_BODY_KEYS]);
    let outcome: PhotoStudioReprocessStartedDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.start.execute(context, { body: input });
      if (result.ok) outcome = startedDto(result.value);
      else if (
        result.error.code === 'second-factor.required' ||
        result.error.code === 'second-factor.enrolment-required'
      ) {
        outcome = fail(403, result.error.code, { actionKey: result.error.actionKey });
      } else outcome = refusalWith(STATUS, result.error, response, context);
    }
    return this.#settle('catalog.start-photo-studio-reprocess-route', context, outcome);
  }

  #settle<T extends object>(msg: string, context: CallContext, outcome: T | HttpException): T {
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
