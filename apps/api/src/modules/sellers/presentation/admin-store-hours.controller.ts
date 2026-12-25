import { Controller, Get, Logger, Param, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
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
  ViewStoreHoursUseCase,
  type AdminStoreHoursView,
} from '../application/use-cases/view-store-hours.use-case';
import { PAUSE_REASONS } from '../domain/store-status';
import { errorOf } from './my-file.answer';
import { SellersErrorBody } from './my-file.dto';
import { periodBody, SpecialDayBody, weekBody, WeeklyPeriodBody } from './store-hours.controller';

export class AdminStoreShortStatusBody {
  @ApiProperty({ enum: ['busy', 'paused'] }) kind!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) until!: string;
  @ApiProperty({ type: Number, nullable: true, description: 'Busy only.' })
  extraMinutes!: number | null;
  @ApiProperty({
    type: String,
    enum: PAUSE_REASONS,
    nullable: true,
    description: 'Paused only; buyers never see it.',
  })
  reason!: string | null;
}

export class AdminStoreClosedDaysBody {
  @ApiProperty({ example: '2027-03-20' }) firstDate!: string;
  @ApiProperty({ example: '2027-03-22' }) lastDate!: string;
  @ApiProperty({ type: String, nullable: true, description: 'What buyers read.' })
  message!: string | null;
}

export class AdminPauseReasonBody {
  @ApiProperty({ enum: PAUSE_REASONS }) reason!: string;
  @ApiProperty() count!: number;
  @ApiProperty() minutes!: number;
}

export class AdminStorePausesBody {
  @ApiProperty({ format: 'date-time', description: 'The start of the last 30 days.' })
  from!: string;
  @ApiProperty({ format: 'date-time' }) to!: string;
  @ApiProperty() count!: number;
  @ApiProperty({ description: 'Minutes on the clock, nights included.' }) minutes!: number;
  @ApiProperty({ description: 'The part inside opening hours, by the hours the store has now.' })
  openMinutes!: number;
  @ApiProperty({ type: [AdminPauseReasonBody], description: 'The reasons given, longest first.' })
  reasons!: AdminPauseReasonBody[];
  @ApiProperty({ description: 'There were more pauses than were added up: the totals are low.' })
  more!: boolean;
}

export class AdminStoreHoursBody {
  @ApiProperty({
    description: "The Market's switch: false, the hours and the status have no effect on orders.",
  })
  enabled!: boolean;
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
  @ApiProperty({ enum: ['open', 'busy', 'paused', 'closed'], description: 'What the store set.' })
  status!: string;
  @ApiProperty({ description: 'Whether it is inside its opening hours and not paused or closed.' })
  openNow!: boolean;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When status or openNow changes by itself.',
  })
  changesAt!: string | null;
  @ApiProperty({ type: AdminStoreShortStatusBody, nullable: true })
  shortStatus!: AdminStoreShortStatusBody | null;
  @ApiProperty({
    type: AdminStoreClosedDaysBody,
    nullable: true,
    description: 'In force (firstDate is today or before) or planned.',
  })
  closedDays!: AdminStoreClosedDaysBody | null;
  @ApiProperty({ type: AdminStorePausesBody }) pauses!: AdminStorePausesBody;
}

const bodyOf = (view: AdminStoreHoursView): AdminStoreHoursBody => {
  const { shortStatus: short, closedDays: closed, pauses } = view;
  return {
    enabled: view.enabled,
    zone: view.zone,
    week: view.week === null ? null : weekBody(view.week),
    marketWeek: weekBody(view.marketWeek),
    specialDays: view.specialDays.map(({ date, periods, label }) => ({
      date: date.toString(),
      periods: periods.map(periodBody),
      label,
    })),
    status: view.state.status,
    openNow: view.state.openNow,
    changesAt: view.state.changesAt?.toString() ?? null,
    shortStatus:
      short === null
        ? null
        : {
            kind: short.kind,
            startsAt: short.startsAt.toString(),
            until: short.until.toString(),
            extraMinutes: short.kind === 'busy' ? short.extraMinutes : null,
            reason: short.reason,
          },
    closedDays:
      closed === null
        ? null
        : {
            firstDate: closed.firstDate.toString(),
            lastDate: closed.lastDate.toString(),
            message: closed.message,
          },
    pauses: {
      from: pauses.from.toString(),
      to: pauses.to.toString(),
      count: pauses.count,
      minutes: pauses.minutes,
      openMinutes: pauses.openMinutes,
      reasons: pauses.reasons.map(({ reason, count, minutes }) => ({ reason, count, minutes })),
      more: pauses.more,
    },
  };
};

/**
 * A store's opening hours, status and pauses for an admin (ADR-0064 decision 10; seller panel
 * upgrade PR 1.7). Read only; who may read is the use case's gate.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin')
export class AdminStoreHoursController {
  readonly #logger = new Logger('AdminStoreHoursController');

  constructor(private readonly view: ViewStoreHoursUseCase) {}

  @Get(':sellerId/store-hours')
  @ApiOperation({
    summary: "Read a store's opening hours, status and pauses of the last 30 days (admin)",
    description: 'Needs sellers.seller.view. Approved sellers only.',
  })
  @ApiParam({ name: 'sellerId', description: 'The seller id (UUID).' })
  @ApiOkResponse({ type: AdminStoreHoursBody })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({
    type: SellersErrorBody,
    description: 'file.not-found: unknown, of another Market or not approved',
  })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'sellers.unavailable' })
  async getStoreHours(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminStoreHoursBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { sellerId });
    this.#logger.log({
      msg: 'sellers.store-hours-admin-read',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw errorOf(result.error, response);
    return bodyOf(result.value);
  }
}
