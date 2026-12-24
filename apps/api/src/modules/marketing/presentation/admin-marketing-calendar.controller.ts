import { Body, Controller, Get, Logger, Param, Put, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ConfirmOccasionDates } from '../application/use-cases/confirm-occasion-dates.use-case';
import { ViewMarketingCalendar } from '../application/use-cases/view-marketing-calendar.use-case';
import { DOCS, bodyOf, noStore, refuseUnknown, settle } from './http-answers';
import {
  MarketingCalendarBody,
  OccasionDatesBody,
  OccasionDatesRequest,
  marketingCalendarBody,
  occasionDatesBody,
} from './marketing.dto';

/** The marketing calendar (admin): campaigns and occasions, and the confirmed dates of a year. */
@ApiTags('marketing')
@RoutePopulation('admin')
@ReadsSession()
@Controller('marketing/admin')
export class AdminMarketingCalendarController {
  readonly #logger = new Logger('AdminMarketingCalendarController');

  constructor(
    private readonly view: ViewMarketingCalendar,
    private readonly confirm: ConfirmOccasionDates,
  ) {}

  @Get('calendar')
  @ApiOperation({
    summary: 'Campaigns and occasions between two days (admin)',
    description:
      'Needs marketing.campaign.view. Days are calendar days of the Market, both included, at most ' +
      '400. An occasion whose year has no confirmed dates is listed without dates: the system ' +
      'never works them out.',
  })
  @ApiQuery({ name: 'from', required: true, description: 'YYYY-MM-DD' })
  @ApiQuery({ name: 'to', required: true, description: 'YYYY-MM-DD' })
  @ApiOkResponse({ type: MarketingCalendarBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async calendar(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MarketingCalendarBody> {
    noStore(response);
    refuseUnknown(request.query, ['from', 'to']);
    const { from, to } = request.query;
    const result = await this.view.execute(context, { from, to });
    return marketingCalendarBody(settle(this.#logger, 'marketing.calendar-route', context, result));
  }

  @Put('occasions/:key/:year')
  @ApiOperation({
    summary: 'Confirm the dates of an occasion in one year (admin manager)',
    description:
      'Needs marketing.campaign.manage. Audited. Confirming again corrects the dates; campaigns ' +
      'keep their own.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam({ name: 'key' })
  @ApiParam({ name: 'year', description: 'The year the occasion starts in.' })
  @ApiBody({ type: OccasionDatesRequest })
  @ApiOkResponse({ type: OccasionDatesBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async putOccasionDates(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('key') key: string,
    @Param('year') year: string,
    @Body() requestBody: unknown,
  ): Promise<OccasionDatesBody> {
    noStore(response);
    const { startsOn, endsOn } = bodyOf(request, requestBody, ['startsOn', 'endsOn']);
    const input = { key, year: /^\d{4}$/.test(year) ? Number(year) : null, startsOn, endsOn };
    const result = await this.confirm.execute(context, input);
    return occasionDatesBody(settle(this.#logger, 'marketing.occasion-route', context, result));
  }
}
