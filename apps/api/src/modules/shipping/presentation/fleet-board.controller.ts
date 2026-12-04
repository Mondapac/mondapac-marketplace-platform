import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiQuery,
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
import { ViewFleetBoard } from '../application/use-cases/view-fleet-board.use-case';
import { FLEET_BOARD_RANGES } from '../domain/fleet-board';
import { refusal } from './http-answers';

export class FleetBoardRowBody {
  @ApiProperty({ description: 'The fleet code' }) fleet!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ description: 'Whether the fleet is on for the Market' }) enabled!: boolean;
  @ApiProperty({ description: 'Open deliveries now' }) active!: number;
  @ApiProperty({ description: 'Deliveries with a problem now' }) problems!: number;
  @ApiProperty({ description: 'Open deliveries with no update for longer than the limit' })
  noUpdate!: number;
  @ApiProperty({ description: 'Deliveries booked in the period' }) shipments!: number;
  @ApiProperty({ enum: ['webhook', 'poll'], description: 'How the fleet reports' })
  feed!: string;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Median minutes from booked to delivered in the period (null: none delivered)',
  })
  medianBookedToDeliveredMinutes!: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'When the fleet last pushed or was polled (null: never)',
  })
  lastFeedAt!: string | null;
}

export class FleetBoardBody {
  @ApiProperty({ enum: FLEET_BOARD_RANGES }) range!: string;
  @ApiProperty({ description: 'The start of the period (instant)' }) since!: string;
  @ApiProperty({ description: 'The "No update" limit in minutes' }) noUpdateMinutes!: number;
  @ApiProperty({ type: [FleetBoardRowBody] }) fleets!: FleetBoardRowBody[];
}

const ERROR = { type: Object };

/**
 * The Fleet board of the admin Shipments page: per fleet, how deliveries are going. Thin adapter:
 * the use case works behind `shipping.carrier-delivery.view`. Every answer is `no-store`.
 */
@ApiTags('shipping')
@RoutePopulation('admin')
@ReadsSession()
@Controller('shipping/admin/fleet-board')
export class FleetBoardController {
  readonly #logger = new Logger('FleetBoardController');

  constructor(private readonly view: ViewFleetBoard) {}

  @Get()
  @ApiOperation({
    summary: 'How each fleet is doing: active, problems, no update, median time and feed health',
    description:
      'Needs shipping.carrier-delivery.view. `range` is today (the Market day, default) or 7d. ' +
      'Every real fleet is listed, enabled or not; a fleet with `enabled` false or `shipments` 0 is ' +
      'shown as text by the panel, never as zeros.',
  })
  @ApiQuery({ name: 'range', required: false, enum: FLEET_BOARD_RANGES })
  @ApiOkResponse({ type: FleetBoardBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async read(
    @Call() context: CallContext,
    @Query('range') range: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { range });
    this.#logger.log({
      msg: 'shipping.view-fleet-board-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
