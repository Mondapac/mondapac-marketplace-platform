import { Controller, Get, HttpException, Logger, Param, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiBadRequestResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  AdminSellerPhotoStudioRead,
  type AdminSellerPhotoStudio,
} from '../application/use-cases/admin-seller-photo-studio.use-case';
import { refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.unavailable': 503,
});

const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

export class SellerPhotoStudioCountsDto {
  @ApiProperty({ minimum: 0, description: 'Clean photos of the seller’s own products.' })
  photos!: number;

  @ApiProperty({
    minimum: 0,
    description: 'Photos on the Original (the seller or an admin chose).',
  })
  original!: number;

  @ApiProperty({ minimum: 0, description: 'Of the Original photos, those an admin forced.' })
  originalForced!: number;

  @ApiProperty({ minimum: 0, description: 'Photos with a studio set.' })
  studio!: number;

  @ApiProperty({ minimum: 0, description: 'Photos with a job queued or running.' })
  processing!: number;

  @ApiProperty({ minimum: 0, description: 'Photos whose job failed and that have no studio set.' })
  failed!: number;

  @ApiProperty({ minimum: 0, description: 'Photos the studio has not touched yet.' })
  waiting!: number;
}

export class AdminSellerPhotoStudioDto {
  @ApiProperty({ description: 'The Market’s studio switch.' })
  studioEnabled!: boolean;

  @ApiProperty({ description: 'Background removal can run in the Market now.' })
  cutoutAvailable!: boolean;

  @ApiProperty({ minimum: 0, description: 'Photos counted for the quota this month.' })
  used!: number;

  @ApiProperty({ example: '2027-01-01', description: 'The day the count starts again.' })
  resetsOn!: string;

  @ApiProperty({ type: SellerPhotoStudioCountsDto })
  photos!: SellerPhotoStudioCountsDto;
}

/**
 * The admin seller page's Photo studio card (photo studio 3i): one seller's studio numbers. A thin
 * adapter over one use case; `no-store`. The seller's mode and limit come from memberships.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/sellers/:sellerId/photo-studio')
export class AdminSellerPhotoStudioController {
  readonly #logger = new Logger('AdminSellerPhotoStudioController');

  constructor(private readonly read: AdminSellerPhotoStudioRead) {}

  @Get()
  @ApiOperation({
    summary: "One seller's photo studio numbers (admin)",
    description:
      'Needs catalog.product.view. The Market’s studio and cutout switches, the photos counted ' +
      'against the seller’s quota this Market calendar month, and how many of the seller’s photos ' +
      'are Studio, Original, Processing, Failed or Waiting.',
  })
  @ApiOkResponse({ type: AdminSellerPhotoStudioDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async get(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminSellerPhotoStudioDto> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, { sellerId });
    const outcome: AdminSellerPhotoStudio | HttpException = result.ok
      ? result.value
      : refusalWith(STATUS, result.error, response, context);
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg: 'catalog.admin-seller-photo-studio-route',
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
