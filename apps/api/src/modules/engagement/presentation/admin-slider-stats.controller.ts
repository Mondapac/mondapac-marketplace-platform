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
import { ViewSliderStats } from '../application/use-cases/view-slider-stats.use-case';
import { MAX_SLIDER_STATS_DAYS, MAX_SLIDER_STATS_IDS } from '../domain/slider-count';
import { SliderStatsListBody, sliderStatsListBody } from './engagement.dto';
import { logRoute, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * How often the slides of sliders were seen and clicked, for admins (slider PR 4.1): the numbers
 * beside the Sliders list and on a slider's Performance tab. Needs storefront's
 * `storefront.slide.read`. Aggregate daily numbers only: no person, cookie or address is kept,
 * so none can be shown. The answer is `no-store`.
 */
@ApiTags('engagement')
@RoutePopulation('admin')
@ReadsSession()
@Controller('engagement/admin/slider-stats')
export class AdminSliderStatsController {
  readonly #logger = new Logger('AdminSliderStatsController');

  constructor(private readonly stats: ViewSliderStats) {}

  @Get()
  @ApiOperation({
    summary: 'Slider impressions and clicks per slide, screen class and day (admin)',
    description:
      `Needs storefront.slide.read. ids (1 to ${MAX_SLIDER_STATS_IDS}, comma separated), ` +
      `from and to are required; at most ${MAX_SLIDER_STATS_DAYS} days, both included (UTC). ` +
      'One entry per asked slider in the order asked, with its slides (removed ones included) and ' +
      'days; zeros for a slider with no counts or ' +
      'of another Market. The numbers are unverified (anyone can send a live id; clicks may ' +
      'exceed impressions): never use them for automatic ranking, selection or payouts.',
  })
  @ApiQuery({ name: 'ids', required: true, description: 'Slider ids (uuid), comma separated.' })
  @ApiQuery({ name: 'from', required: true, description: 'First UTC day, YYYY-MM-DD.' })
  @ApiQuery({ name: 'to', required: true, description: 'Last UTC day, YYYY-MM-DD.' })
  @ApiOkResponse({ type: SliderStatsListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<SliderStatsListBody> {
    // Set first, so an error answer is `no-store` too.
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.stats.execute(context, { query });
    logRoute(
      this.#logger,
      'engagement.view-slider-stats-route',
      context,
      result.ok ? 'ok' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sliderStatsListBody(result.value);
  }
}
