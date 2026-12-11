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
import { CUTOUT_MODES } from '../application/use-cases/set-photo-cutout.use-case';
import {
  PHOTO_STUDIO_SETTINGS_BODY_KEYS,
  STUDIO_FILL_PERCENT_MAX,
  STUDIO_FILL_PERCENT_MIN,
  STUDIO_STRENGTH_MAX,
  STUDIO_STRENGTH_MIN,
  SetPhotoStudioSettings,
} from '../application/use-cases/set-photo-studio-settings.use-case';
import {
  ViewPhotoStudioSettings,
  type PhotoStudioSettingsView,
} from '../application/use-cases/view-photo-studio-settings.use-case';
import { closedBody, fail, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'conflict.stale': 409,
  'access.unavailable': 503,
});

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

export class PhotoStudioSettingsRequest {
  @ApiProperty({ description: 'The studio on for this Market: new photos get a studio version.' })
  enabled!: boolean;

  @ApiProperty({ pattern: '^#[0-9A-Fa-f]{6}$', example: '#FFFFFF' })
  backgroundHex!: string;

  @ApiProperty({
    minimum: STUDIO_FILL_PERCENT_MIN,
    maximum: STUDIO_FILL_PERCENT_MAX,
    description: 'How much of the square the product fills, in percent.',
  })
  fillPercent!: number;

  @ApiProperty({ minimum: STUDIO_STRENGTH_MIN, maximum: STUDIO_STRENGTH_MAX })
  shadowStrength!: number;

  @ApiProperty({ minimum: STUDIO_STRENGTH_MIN, maximum: STUDIO_STRENGTH_MAX })
  retouchStrength!: number;

  @ApiProperty({
    description:
      "The invisible mark (phase 3g): every studio size carries the photo's mark number, read back by Check a photo.",
  })
  invisibleMark!: boolean;

  @ApiProperty({
    minimum: 0,
    description: 'The version the screen read (GET); another one is 409 conflict.stale.',
  })
  expectedVersion!: number;
}

export class PhotoStudioSettingsDto {
  @ApiProperty()
  enabled!: boolean;

  @ApiProperty({ example: '#FFFFFF' })
  backgroundHex!: string;

  @ApiProperty()
  fillPercent!: number;

  @ApiProperty()
  shadowStrength!: number;

  @ApiProperty()
  retouchStrength!: number;

  @ApiProperty()
  invisibleMark!: boolean;

  @ApiProperty({ enum: CUTOUT_MODES, description: 'Read only here (its own route changes it).' })
  cutoutMode!: string;

  @ApiProperty({ description: 'The expectedVersion of the next change; 0 = the defaults.' })
  version!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  changedAt!: string | null;
}

export class PhotoStudioSettingsChangedDto extends PhotoStudioSettingsDto {
  @ApiProperty({ description: 'False when the values were already in force (nothing written).' })
  changed!: boolean;
}

const dto = (view: PhotoStudioSettingsView): PhotoStudioSettingsDto => ({
  enabled: view.enabled,
  backgroundHex: view.backgroundHex,
  fillPercent: view.fillPercent,
  shadowStrength: view.shadowStrength,
  retouchStrength: view.retouchStrength,
  invisibleMark: view.invisibleMark,
  cutoutMode: view.cutoutMode,
  version: view.version,
  changedAt: view.changedAt === null ? null : view.changedAt.toString(),
});

/**
 * The Market's photo studio settings (photo studio phase 3a; admin Settings › Photo studio ›
 * Studio). Thin adapters, one use case per route; JSON only, closed body, `Cache-Control:
 * no-store`. The two-step code is spent by the change itself (switching the studio off alone needs
 * none), so the route has no step-up guard.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/photo-studio/settings')
export class PhotoStudioSettingsController {
  readonly #logger = new Logger('PhotoStudioSettingsController');

  constructor(
    private readonly view: ViewPhotoStudioSettings,
    private readonly set: SetPhotoStudioSettings,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The photo studio settings (admin)',
    description:
      'Needs catalog.photo-cutout.manage (the Photo studio page key): the studio on or off, the ' +
      'background, the fill, the shadow and retouch strength, and the cutout mode (read only). ' +
      'Version 0 is the defaults (studio off).',
  })
  @ApiOkResponse({ type: PhotoStudioSettingsDto })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PhotoStudioSettingsDto> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    const outcome = result.ok
      ? dto(result.value)
      : refusalWith(STATUS, result.error, response, context);
    return this.#settle('catalog.view-photo-studio-settings-route', context, outcome);
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change the photo studio settings (admin)',
    description:
      'Needs catalog.photo-cutout.manage (protected); refused in an acting-as session. Every ' +
      'change but switching the studio off alone needs a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for catalog.photo-studio.change; without it 403 ' +
      'second-factor.required with details.actionKey). The same values change nothing. Each ' +
      'change is a new studio settings version and an audit row; it applies to photos uploaded ' +
      'from then on.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PhotoStudioSettingsRequest })
  @ApiOkResponse({ type: PhotoStudioSettingsChangedDto })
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
  ): Promise<PhotoStudioSettingsChangedDto> {
    response.setHeader('Cache-Control', 'no-store');
    const input = closedBody(request, body, [...PHOTO_STUDIO_SETTINGS_BODY_KEYS]);
    let outcome: PhotoStudioSettingsChangedDto | HttpException;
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
    return this.#settle('catalog.set-photo-studio-settings-route', context, outcome);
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
