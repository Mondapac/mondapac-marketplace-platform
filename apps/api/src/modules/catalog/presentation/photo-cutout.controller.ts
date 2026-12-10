import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Put,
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
import {
  CUTOUT_DAILY_CAP_MAX,
  CUTOUT_DAILY_CAP_MIN,
  CUTOUT_MODES,
  PHOTO_CUTOUT_BODY_KEYS,
  SetPhotoCutout,
} from '../application/use-cases/set-photo-cutout.use-case';
import {
  ViewPhotoCutout,
  type PhotoCutoutView,
} from '../application/use-cases/view-photo-cutout.use-case';
import { closedBody, fail, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'conflict.stale': 409,
  'access.unavailable': 503,
});

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

export class PhotoCutoutRequest {
  @ApiProperty({ enum: CUTOUT_MODES, description: '`off`, or `local-cpu` (the model on the CPU).' })
  mode!: string;

  @ApiProperty({
    minimum: CUTOUT_DAILY_CAP_MIN,
    maximum: CUTOUT_DAILY_CAP_MAX,
    description: 'The most cutouts the photo worker may start in 24 hours.',
  })
  dailyCap!: number;

  @ApiProperty({
    minimum: 0,
    description: 'The version the screen read (GET); another one is 409 conflict.stale.',
  })
  expectedVersion!: number;
}

export class PhotoCutoutDto {
  @ApiProperty({ enum: CUTOUT_MODES })
  mode!: string;

  @ApiProperty()
  dailyCap!: number;

  @ApiProperty({ description: 'The expectedVersion of the next change; 0 = the defaults.' })
  version!: number;

  @ApiProperty({ description: 'Whether the photo studio is on (without it no cutout runs).' })
  studioOn!: boolean;

  @ApiProperty({ description: 'Cutouts the worker started in the last 24 hours.' })
  runsLast24h!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  changedAt!: string | null;
}

export class PhotoCutoutChangedDto extends PhotoCutoutDto {
  @ApiProperty({ description: 'False when the values were already in force (nothing written).' })
  changed!: boolean;
}

const dto = (view: PhotoCutoutView): PhotoCutoutDto => ({
  mode: view.mode,
  dailyCap: view.dailyCap,
  version: view.version,
  studioOn: view.studioOn,
  runsLast24h: view.runsLast24h,
  changedAt: view.changedAt === null ? null : view.changedAt.toString(),
});

/**
 * The Market's photo cutout switch (photo studio phase 2c-1; admin Settings > Photo studio >
 * Cutout engine, and the red banner on every admin page while it is on). Thin adapters, one use
 * case per route; JSON only, closed body, `Cache-Control: no-store`. The two-step code is spent
 * by the change itself (switching off alone needs none), so the route has no step-up guard.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/photo-studio/cutout')
export class PhotoCutoutController {
  readonly #logger = new Logger('PhotoCutoutController');

  constructor(
    private readonly view: ViewPhotoCutout,
    private readonly set: SetPhotoCutout,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The photo cutout switch (admin)',
    description:
      'Any admin of the Market (the banner): the mode, the daily cap, the cutouts of the last ' +
      '24 hours and whether the studio is on. Version 0 is the defaults (off).',
  })
  @ApiOkResponse({ type: PhotoCutoutDto })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PhotoCutoutDto> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    const outcome = result.ok
      ? dto(result.value)
      : refusalWith(STATUS, result.error, response, context);
    return this.#settle('catalog.view-photo-cutout-route', context, outcome);
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Switch the photo cutout engine and set its daily cap (admin)',
    description:
      'Needs catalog.photo-cutout.manage (protected); refused in an acting-as session. Every ' +
      'change but switching off alone needs a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for catalog.photo-cutout.change; without it 403 ' +
      'second-factor.required with details.actionKey). The same values change nothing. Each ' +
      'change is a new studio settings version and an audit row; the photo worker reads it ' +
      'before each photo.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PhotoCutoutRequest })
  @ApiOkResponse({ type: PhotoCutoutChangedDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'request.csrf, access.denied (also an acting-as session), second-factor.required or ' +
      'second-factor.enrolment-required (details.actionKey)',
  })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'conflict.stale' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async change(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<PhotoCutoutChangedDto> {
    response.setHeader('Cache-Control', 'no-store');
    const input = closedBody(request, body, [...PHOTO_CUTOUT_BODY_KEYS]);
    let outcome: PhotoCutoutChangedDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.set.execute(context, { body: input });
      if (result.ok) outcome = { ...dto(result.value), changed: result.value.changed };
      else if (
        result.error.code === 'second-factor.required' ||
        result.error.code === 'second-factor.enrolment-required'
      ) {
        outcome = fail(403, result.error.code, { actionKey: result.error.actionKey });
      } else outcome = refusalWith(STATUS, result.error, response, context);
    }
    return this.#settle('catalog.set-photo-cutout-route', context, outcome);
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
