import { Controller, Get, HttpException, Logger, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  OwnPhotoStudioQuotaRead,
  type OwnPhotoStudioQuota,
} from '../application/use-cases/own-photo-studio-quota.use-case';
import { refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'access.denied': 403,
  'access.unavailable': 503,
});

const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

export class OwnPhotoStudioQuotaDto implements OwnPhotoStudioQuota {
  @ApiProperty({
    description:
      'Background removal can run in the Market now (studio and cutout engine on); false: show no counter.',
  })
  available!: boolean;

  @ApiProperty({ enum: ['automatic', 'manual', 'off'] })
  cutoutMode!: 'automatic' | 'manual' | 'off';

  @ApiProperty({ minimum: 0 })
  cutoutsPerMonth!: number;

  @ApiProperty({
    minimum: 0,
    description: 'Photos counted this Market calendar month (once each, when the cutout starts).',
  })
  used!: number;

  @ApiProperty({ example: '2027-01-01', description: 'The day the count starts again.' })
  resetsOn!: string;
}

/**
 * The seller's own photo studio (photo studio phase 2d): this month's background removal quota for
 * the Photos section of the product form. A thin adapter over one use case; `no-store`.
 */
@ApiTags('catalog')
@RoutePopulation('seller')
@ReadsSession()
@Controller('catalog/seller/photo-studio')
export class OwnPhotoStudioController {
  readonly #logger = new Logger('OwnPhotoStudioController');

  constructor(private readonly quota: OwnPhotoStudioQuotaRead) {}

  @Get('quota')
  @ApiOperation({
    summary: "The seller's background removal this month",
    description:
      'Needs catalog.own-product.view. The mode and monthly limit of the membership ' +
      '(catalog.photo-studio), the photos counted this Market calendar month and the day the count ' +
      'starts again.',
  })
  @ApiOkResponse({ type: OwnPhotoStudioQuotaDto })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnPhotoStudioQuotaDto> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.quota.execute(context, {});
    const outcome: OwnPhotoStudioQuotaDto | HttpException = result.ok
      ? { ...result.value }
      : refusalWith(STATUS, result.error, response, context);
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg: 'catalog.own-photo-studio-quota-route',
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
