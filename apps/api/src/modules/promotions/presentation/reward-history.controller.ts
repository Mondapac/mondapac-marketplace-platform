import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiQuery,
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
  ViewRewardHistory,
  type RewardHistory,
} from '../application/use-cases/view-reward-history.use-case';
import { REWARD_EVENT_KINDS, type RewardEventKind } from '../domain/reward-history';
import { closedQuery, limitOf, refusal } from './http-answers';

const ERROR = { type: Object };

export class RewardEventBody {
  @ApiProperty({ description: 'Unique in the list; it names no record of another route.' })
  id!: string;
  @ApiProperty({ enum: REWARD_EVENT_KINDS }) kind!: RewardEventKind;
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ description: 'Minor units; negative for what was used or lost.', example: '-500' })
  amountMinor!: string;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) orderId!: string | null;
}

export class RewardHistoryBody {
  @ApiProperty({ description: 'ISO 4217, the Market currency.' }) currency!: string;
  @ApiProperty({ type: [RewardEventBody] }) items!: RewardEventBody[];
  @ApiProperty({ nullable: true, type: String, description: 'Null on the last page.' })
  nextCursor!: string | null;
}

const rewardHistoryBody = ({ currency, items, nextCursor }: RewardHistory): RewardHistoryBody => ({
  currency,
  items: items.map(({ id, kind, at, amountMinor, orderId }) => ({
    id,
    kind,
    at: at.toString(),
    amountMinor: amountMinor.toString(),
    orderId,
  })),
  nextCursor,
});

/** The customer's own history of rewards (marketing plan PR 3.9), `Cache-Control: no-store`. */
@ApiTags('promotions')
@RoutePopulation('customer')
@ReadsSession()
@Controller('promotions/rewards')
export class RewardHistoryController {
  readonly #logger = new Logger('RewardHistoryController');

  constructor(private readonly view: ViewRewardHistory) {}

  @Get('history')
  @ApiOperation({
    summary: 'What the customer earned and used, newest first',
    description:
      'Coupons their paid orders used, and store credit that came or left. It answers while ' +
      'promotions are off. A page can hold fewer rows than `limit` and still have a next one. ' +
      'When the store credit cannot be read the whole answer is 503.',
  })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 50; 20 when absent.' })
  @ApiQuery({ name: 'cursor', required: false, description: '`nextCursor` of the page before.' })
  @ApiOkResponse({ type: RewardHistoryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async history(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const unknown = closedQuery(query, ['limit', 'cursor']);
    if (unknown !== null) throw unknown;
    const result = await this.view.execute(context, {
      limit: limitOf(query.limit),
      cursor: query.cursor,
    });
    this.#logger.log({
      msg: 'promotions.view-reward-history-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return rewardHistoryBody(result.value);
  }
}
