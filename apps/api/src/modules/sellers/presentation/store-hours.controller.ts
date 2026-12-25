import { Body, Controller, Get, HttpCode, Logger, Put, Req, Res } from '@nestjs/common';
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
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  StoreHoursRead,
  type StoreHoursView,
} from '../application/use-cases/store-hours-read.use-case';
import { StoreHoursSave } from '../application/use-cases/store-hours-save.use-case';
import { errorOf, fail, type MyFileError } from './my-file.answer';
import { isRecord, unknownFields } from './my-file.body';
import { SellersErrorBody } from './my-file.dto';

export class OpenPeriodBody {
  @ApiProperty({ minimum: 0, maximum: 1439, description: 'Minutes after midnight, in `zone`.' })
  startMinute!: number;
  @ApiProperty({
    minimum: 1,
    maximum: 1440,
    description: 'Minutes on the clock; a period may pass midnight and stays with its start day.',
  })
  lengthMinutes!: number;
}

export class WeeklyPeriodBody extends OpenPeriodBody {
  @ApiProperty({ minimum: 1, maximum: 7, description: 'ISO weekday, 1 Monday to 7 Sunday.' })
  startDay!: number;
}

export class SpecialDayBody {
  @ApiProperty({ example: '2027-03-20', description: 'A local date of the store.' })
  date!: string;
  @ApiProperty({ type: [OpenPeriodBody], description: 'Empty: closed that day.' })
  periods!: OpenPeriodBody[];
  @ApiProperty({
    type: String,
    nullable: true,
    maxLength: 60,
    description: 'Public: what buyers read beside the date. null: none.',
  })
  label!: string | null;
}

export class StoreHoursLimitsBody {
  @ApiProperty() periodsPerDayMax!: number;
  @ApiProperty() specialDaysMax!: number;
  @ApiProperty({ description: 'How far ahead a special day or a closing may lie, in days.' })
  daysAheadMax!: number;
  @ApiProperty({ description: 'The longest busy time or pause, in minutes.' })
  pauseMaxMinutes!: number;
  @ApiProperty({ type: [Number], description: 'The extra minutes a busy store chooses from.' })
  busyStepsMinutes!: number[];
  @ApiProperty({ description: 'The longest closing in days, closed special days included.' })
  closedDaysMax!: number;
}

export class CalendarHolidayBody {
  @ApiProperty({ example: '2027-03-26' }) date!: string;
  @ApiProperty({ description: 'May be sent as the label of a special day.' }) name!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'For the store only, for example where the holiday applies.',
  })
  note!: string | null;
}

export class SpecialDayCalendarBody {
  @ApiProperty({
    type: [CalendarHolidayBody],
    description: "Published public holidays in the store's zone, by date. None is set by itself.",
  })
  holidays!: CalendarHolidayBody[];
  @ApiProperty({
    type: [String],
    description: 'Occasions whose date moves: names only, the store gives the dates.',
  })
  occasions!: string[];
}

export class SaveStoreHoursRequest {
  @ApiProperty({ description: 'The version they were read at (stale: conflict.stale).' })
  expectedVersion!: number;
  @ApiProperty({
    type: [WeeklyPeriodBody],
    nullable: true,
    description: "null: follow the Market's hours. Never an empty list.",
  })
  week!: WeeklyPeriodBody[] | null;
  @ApiProperty({ type: [SpecialDayBody], description: 'All of them, from today on.' })
  specialDays!: SpecialDayBody[];
}

export class StoreHoursBody {
  @ApiProperty({
    description: "The Market's switch: false, the hours have no effect and no page shows them.",
  })
  enabled!: boolean;
  @ApiProperty({ description: 'Name this as expectedVersion in the next save (0: never saved).' })
  version!: number;
  @ApiProperty({ description: "The store's own IANA time zone." }) zone!: string;
  @ApiProperty({
    type: [WeeklyPeriodBody],
    nullable: true,
    description: 'null: the store follows marketWeek.',
  })
  week!: WeeklyPeriodBody[] | null;
  @ApiProperty({ type: [WeeklyPeriodBody], description: 'The hours of a store without its own.' })
  marketWeek!: WeeklyPeriodBody[];
  @ApiProperty({ type: [SpecialDayBody], description: 'From today on, by date.' })
  specialDays!: SpecialDayBody[];
  @ApiProperty({ type: StoreHoursLimitsBody }) limits!: StoreHoursLimitsBody;
  @ApiProperty({ type: SpecialDayCalendarBody }) calendar!: SpecialDayCalendarBody;
}

const FIELDS = ['expectedVersion', 'week', 'specialDays'] as const;
const NO_STORE = 'no-store';

export const periodBody = (period: OpenPeriodBody): OpenPeriodBody => ({
  startMinute: period.startMinute,
  lengthMinutes: period.lengthMinutes,
});
export const weekBody = (week: StoreHoursView['marketWeek']): WeeklyPeriodBody[] =>
  week.map((period) => ({ startDay: period.startDay, ...periodBody(period) }));

const bodyOf = (view: StoreHoursView): StoreHoursBody => ({
  enabled: view.enabled,
  version: view.version,
  zone: view.zone,
  week: view.week === null ? null : weekBody(view.week),
  marketWeek: weekBody(view.marketWeek),
  specialDays: view.specialDays.map(({ date, periods, label }) => ({
    date: date.toString(),
    periods: periods.map(periodBody),
    label,
  })),
  limits: { ...view.limits, busyStepsMinutes: [...view.limits.busyStepsMinutes] },
  calendar: {
    holidays: view.calendar.holidays.map(({ date, name, note }) => ({
      date: date.toString(),
      name,
      note,
    })),
    occasions: [...view.calendar.occasions],
  },
});

/**
 * The store's opening hours over HTTP (ADR-0064; seller panel upgrade PR 1.1). No route takes a
 * seller id: the seller is the session's own.
 */
@ApiTags('sellers')
@RoutePopulation('seller')
@ReadsSession()
@Controller('sellers/store-hours')
export class StoreHoursController {
  readonly #logger = new Logger('StoreHoursController');

  constructor(
    private readonly read: StoreHoursRead,
    private readonly save: StoreHoursSave,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The store's weekly hours and special days",
    description:
      'Needs sellers.store-hours.view; an approved seller, or one that waits with an application it ' +
      'sent (ADR-0071; in development and test only).',
  })
  @ApiOkResponse({ type: StoreHoursBody })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({
    type: SellersErrorBody,
    description: 'access.denied or access.seller-not-approved',
  })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'sellers.unavailable' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StoreHoursBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const result = await this.read.execute(context, {});
    return bodyOf(this.settle('sellers.store-hours-read', context, response, result, 'read'));
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: "Set the store's weekly hours and special days",
    description:
      'All of them; they take the place of the saved ones. validation.failed names each problem by ' +
      'path: overlap (periods run into each other), overlap-day-before and overlap-day-after (a ' +
      'special day against its neighbour), no-open-day, closed-too-long (closed special days in a ' +
      'row, over limits.closedDaysMax) and too-little-open-time (an order could not reach the end of ' +
      'its acceptance time). A stale expectedVersion is conflict.stale; store-hours.switched-off ' +
      "while the Market's store hours are off. Needs " +
      'sellers.store-hours.manage. Audited; no event.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SaveStoreHoursRequest })
  @ApiOkResponse({ type: StoreHoursBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({
    type: SellersErrorBody,
    description: 'request.csrf, access.denied or access.seller-not-approved',
  })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'conflict.stale (read and retry) or store-hours.switched-off',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: SellersErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<StoreHoursBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const msg = 'sellers.store-hours-save';
    if (request.is('application/json') !== 'application/json') {
      this.log(msg, context, 'request.body-unsupported');
      throw fail(415, 'request.body-unsupported');
    }
    const problems = isRecord(body)
      ? [
          ...unknownFields(body, FIELDS),
          ...FIELDS.filter((path) => body[path] === undefined).map((path) => ({
            path,
            code: 'required',
          })),
        ]
      : [{ path: '', code: 'type' }];
    if (problems.length > 0) {
      this.log(msg, context, 'validation.failed');
      throw fail(400, 'validation.failed', { fields: problems });
    }
    const result = await this.save.execute(context, body as SaveStoreHoursRequest);
    return bodyOf(this.settle(msg, context, response, result, 'saved'));
  }

  private settle<T>(
    msg: string,
    context: CallContext,
    response: Response,
    result: Result<T, MyFileError>,
    okCode: string,
  ): T {
    this.log(msg, context, result.ok ? okCode : result.error.code);
    if (!result.ok) throw errorOf(result.error, response);
    return result.value;
  }

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
