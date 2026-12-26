import { Controller, Get, Res } from '@nestjs/common';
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
import { OwnBuyingStatus } from '../application/use-cases/own-buying-status.use-case';
import { BUYING_CLOSED_REASONS } from '../domain/buying-gate';
import { errorOf } from './my-file.answer';
import { SellersErrorBody } from './my-file.dto';

export class OwnBuyingStatusBody {
  @ApiProperty({ enum: ['open', 'warning', 'closed'] }) state!: string;
  @ApiProperty({
    enum: BUYING_CLOSED_REASONS,
    nullable: true,
    type: String,
    description: 'Why buyers cannot buy now; set when `closed`.',
  })
  reason!: string | null;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'By when the difference with the register should be settled; set when `warning`.',
  })
  settleBy!: string | null;
  @ApiProperty({ description: '`settleBy` has passed.' }) overdue!: boolean;
  @ApiProperty({ description: 'Buying closes at `settleBy`; false: it is only a warning.' })
  closes!: boolean;
}

/** The seller's own notice about its tax registration and buying (tax section PR 0.6). `no-store`. */
@ApiTags('sellers')
@RoutePopulation('seller')
@ReadsSession()
@Controller('sellers/own-buying-status')
export class OwnBuyingStatusController {
  constructor(private readonly read: OwnBuyingStatus) {}

  @Get()
  @ApiOperation({
    summary: 'Whether buyers can buy from me (seller)',
    description:
      "Whether the acting seller's tax registration closes it for buying, and why; never `closed` " +
      'while the Market does not enforce the rule. `warning`: the register contradicts the ' +
      'answer, and buyers can still buy. Approved sellers only.',
  })
  @ApiOkResponse({ type: OwnBuyingStatusBody })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'sellers.unavailable' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnBuyingStatusBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, {});
    if (!result.ok) throw errorOf(result.error, response);
    return { ...result.value, settleBy: result.value.settleBy?.toString() ?? null };
  }
}
