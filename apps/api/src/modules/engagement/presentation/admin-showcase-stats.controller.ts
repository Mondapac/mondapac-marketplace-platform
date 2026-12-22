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
import { ViewShowcaseStats } from '../application/use-cases/view-showcase-stats.use-case';
import { MAX_SHOWCASE_STATS_DAYS, MAX_SHOWCASE_STATS_IDS } from '../domain/showcase-count';
import { ShowcaseStatsListBody, showcaseStatsListBody } from './engagement.dto';
import { logRoute, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * How often showcases were shown and clicked, for admins (showcases phase 5): the numbers beside
 * a page of the Showcases list and on a showcase's edit page. Needs storefront's
 * `storefront.showcase.read`. Aggregate daily numbers only: no person, cookie or address is kept,
 * so none can be shown. The answer is `no-store`.
 */
@ApiTags('engagement')
@RoutePopulation('admin')
@ReadsSession()
@Controller('engagement/admin/showcase-stats')
export class AdminShowcaseStatsController {
  readonly #logger = new Logger('AdminShowcaseStatsController');

  constructor(private readonly stats: ViewShowcaseStats) {}

  @Get()
  @ApiOperation({
    summary: 'Showcase impressions and clicks per day (admin)',
    description:
      `Needs storefront.showcase.read. ids (1 to ${MAX_SHOWCASE_STATS_IDS}, comma separated), ` +
      `from and to are required; at most ${MAX_SHOWCASE_STATS_DAYS} days, both included (UTC). ` +
      'One entry per asked showcase in the order asked; zeros for a showcase with no counts or ' +
      'of another Market. The numbers are unverified (anyone can send a live id; clicks may ' +
      'exceed impressions): never use them for automatic ranking, selection or payouts.',
  })
  @ApiQuery({ name: 'ids', required: true, description: 'Showcase ids (uuid), comma separated.' })
  @ApiQuery({ name: 'from', required: true, description: 'First UTC day, YYYY-MM-DD.' })
  @ApiQuery({ name: 'to', required: true, description: 'Last UTC day, YYYY-MM-DD.' })
  @ApiOkResponse({ type: ShowcaseStatsListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<ShowcaseStatsListBody> {
    // Set first, so an error answer is `no-store` too.
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.stats.execute(context, { query });
    logRoute(
      this.#logger,
      'engagement.view-showcase-stats-route',
      context,
      result.ok ? 'ok' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return showcaseStatsListBody(result.value);
  }
}
