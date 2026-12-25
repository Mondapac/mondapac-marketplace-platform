import { Controller, Get, Header, HttpException, Logger, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import {
  STORE_OPENINGS_MAX,
  StoreOpeningsRead,
  type StoreOpenings,
} from '../application/use-cases/store-openings.use-case';
import { SellersErrorBody } from './my-file.dto';

class OpeningPeriodBody {
  @ApiProperty({ description: "Minutes after midnight on the store's clock." })
  startMinute!: number;
  @ApiProperty({ description: 'Minutes open; past midnight it runs into the next day.' })
  lengthMinutes!: number;
}

class OpeningWeekPeriodBody extends OpeningPeriodBody {
  @ApiProperty({ description: '1 Monday to 7 Sunday.' }) startDay!: number;
}

class OpeningSpecialDayBody {
  @ApiProperty({ format: 'date' }) date!: string;
  @ApiProperty({ type: [OpeningPeriodBody], description: 'Empty: closed that day.' })
  periods!: OpeningPeriodBody[];
  @ApiProperty({ type: String, nullable: true }) label!: string | null;
}

class OpeningClosedDaysBody {
  @ApiProperty({ format: 'date' }) firstDate!: string;
  @ApiProperty({ format: 'date' }) lastDate!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The store's own words: plain text, only once the closing has begun.",
  })
  message!: string | null;
}

export class StoreOpeningBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ description: 'The IANA zone of the store; its hours are on this clock.' })
  zone!: string;
  @ApiProperty({
    enum: ['open', 'busy', 'paused', 'closed'],
    description: 'What the store set. `open` says nothing about the hours: read `openNow`.',
  })
  status!: string;
  @ApiProperty() openNow!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description: 'Open now: when it closes. Null: closed, or no closing in the next days.',
  })
  closesAt!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description: 'Closed now: the next opening. Null: open, or none within 60 days.',
  })
  opensAt!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description: 'Do not show this answer past this instant.',
  })
  changesAt!: string | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Busy: minutes an order takes longer.',
  })
  extraMinutes!: number | null;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      'Paused or closed for days: whether a buyer can still order for after it opens, by Pickup or ' +
      'a Scheduled delivery. Null: any other store, or not known now; say nothing then.',
  })
  takesOrdersForLater!: boolean | null;
  @ApiProperty({ type: [OpeningWeekPeriodBody] }) week!: OpeningWeekPeriodBody[];
  @ApiProperty({ type: [OpeningSpecialDayBody], description: 'The next 28 days, by date.' })
  specialDays!: OpeningSpecialDayBody[];
  @ApiProperty({ type: OpeningClosedDaysBody, nullable: true })
  closedDays!: OpeningClosedDaysBody | null;
}

export class StoreOpeningsBody {
  @ApiProperty({ description: 'False: store hours are off in the Market; show nothing.' })
  enabled!: boolean;
  @ApiProperty({ format: 'date-time' }) asOf!: string;
  @ApiProperty({
    type: [StoreOpeningBody],
    description: 'A store whose hours are not known now is absent.',
  })
  stores!: StoreOpeningBody[];
}

const fail = (status: number, code: string, details?: object): HttpException =>
  new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);

const bodyOf = ({ enabled, asOf, stores }: StoreOpenings): StoreOpeningsBody => ({
  enabled,
  asOf: asOf.toString(),
  stores: stores.map((store) => ({
    sellerId: store.sellerId,
    zone: store.zone,
    status: store.status,
    openNow: store.openNow,
    closesAt: store.closesAt?.toString() ?? null,
    opensAt: store.opensAt?.toString() ?? null,
    changesAt: store.changesAt?.toString() ?? null,
    extraMinutes: store.extraMinutes,
    takesOrdersForLater: store.takesOrdersForLater,
    week: store.week.map(({ startDay, startMinute, lengthMinutes }) => ({
      startDay,
      startMinute,
      lengthMinutes,
    })),
    specialDays: store.specialDays.map(({ date, periods, label }) => ({
      date: date.toString(),
      periods: periods.map(({ startMinute, lengthMinutes }) => ({ startMinute, lengthMinutes })),
      label,
    })),
    closedDays:
      store.closedDays === null
        ? null
        : {
            firstDate: store.closedDays.firstDate.toString(),
            lastDate: store.closedDays.lastDate.toString(),
            message: store.closedDays.message,
          },
  })),
});

/**
 * When stores are open, for the buyer site (ADR-0064). No session is read. `no-store`: a store can
 * pause at any moment, so no copy is kept on the way. Allow-listed fields only: never why it paused.
 */
@ApiTags('sellers')
@RoutePopulation('customer')
@Controller('sellers/store-openings')
export class StoreOpeningsController {
  readonly #logger = new Logger('StoreOpeningsController');

  constructor(private readonly openings: StoreOpeningsRead) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'When stores are open (public)',
    description:
      `No session needed. \`sellerIds\`: a comma list of 1 to ${STORE_OPENINGS_MAX} seller ids. ` +
      'While store hours are off in the Market, `enabled` is false and `stores` is empty.',
  })
  @ApiQuery({ name: 'sellerIds', required: true, type: String })
  @ApiOkResponse({ type: StoreOpeningsBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'sellers.unavailable' })
  async read(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
  ): Promise<StoreOpeningsBody> {
    const sellerIds = query['sellerIds'];
    if (typeof sellerIds !== 'string' || Object.keys(query).length !== 1) {
      throw fail(400, 'validation.failed', { fields: [{ path: 'sellerIds', code: 'required' }] });
    }
    const result = await this.openings.execute(context, { sellerIds: sellerIds.split(',') });
    if (result.ok) return bodyOf(result.value);
    const { error } = result;
    if (error.code === 'validation.failed') throw fail(400, error.code, { fields: error.fields });
    const denied = ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
    if (denied !== undefined) throw fail(denied, error.code);
    this.#logger.warn({
      msg: 'sellers.store-openings-refused',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    throw fail(503, 'sellers.unavailable');
  }
}
