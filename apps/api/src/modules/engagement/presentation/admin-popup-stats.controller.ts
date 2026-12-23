import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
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
import { ViewPopupStats } from '../application/use-cases/view-popup-stats.use-case';
import { MAX_POPUP_STATS_DAYS, MAX_POPUP_STATS_IDS } from '../domain/popup-count';
import { PopupStatsListBody, popupStatsListBody } from './engagement.dto';
import { logRoute, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * How often popups were shown, used and closed, for admins (popup upgrade PR 2.1): the numbers of a
 * popup's Performance card. Needs storefront's `storefront.popup.read`. Aggregate daily numbers
 * only: no person, cookie or address is kept, so none can be shown. The answer is `no-store`.
 */
@ApiTags('engagement')
@RoutePopulation('admin')
@ReadsSession()
@Controller('engagement/admin/popup-stats')
export class AdminPopupStatsController {
  readonly #logger = new Logger('AdminPopupStatsController');

  constructor(private readonly stats: ViewPopupStats) {}

  @Get()
  @ApiOperation({
    summary: 'Popups shown, used and closed per screen class and day (admin)',
    description:
      `Needs storefront.popup.read. ids (1 to ${MAX_POPUP_STATS_IDS}, comma separated), ` +
      `from and to are required; at most ${MAX_POPUP_STATS_DAYS} days, both included (UTC). ` +
      'One entry per asked popup in the order asked, with its days; zeros for a popup with no ' +
      'counts or of another Market. The numbers are unverified (anyone can send a live id; used ' +
      'and closed may exceed shown): never use them for automatic ranking, selection or payouts.',
  })
  @ApiQuery({ name: 'ids', required: true, description: 'Popup ids (uuid), comma separated.' })
  @ApiQuery({ name: 'from', required: true, description: 'First UTC day, YYYY-MM-DD.' })
  @ApiQuery({ name: 'to', required: true, description: 'Last UTC day, YYYY-MM-DD.' })
  @ApiOkResponse({ type: PopupStatsListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<PopupStatsListBody> {
    // Set first, so an error answer is `no-store` too.
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.stats.execute(context, { query });
    logRoute(
      this.#logger,
      'engagement.view-popup-stats-route',
      context,
      result.ok ? 'ok' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return popupStatsListBody(result.value);
  }
}
