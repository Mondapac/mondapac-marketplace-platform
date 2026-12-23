import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ViewPublicStorefrontSearchSettings } from '../application/use-cases/view-public-search-settings.use-case';
import { refusal } from './http-answers';

/** The site search settings the buyer site reads, for the buyer app. No session is read. */
@ApiTags('storefront')
@RoutePopulation('customer')
@Controller('storefront/search-settings')
export class PublicSearchSettingsController {
  readonly #logger = new Logger('PublicSearchSettingsController');

  constructor(private readonly view: ViewPublicStorefrontSearchSettings) {}

  @Get()
  @RateLimit('public-catalogue')
  @ApiOperation({
    summary: 'The site search settings (public)',
    description:
      'No session needed. `popular` is the list of popular searches in the admin’s order: ' +
      '`{ kind: "word", text }` is searched as it is, `{ kind: "category", name, href }` opens the ' +
      'category’s page. A category that is hidden or has no products is left out, asked at each ' +
      'read. With a `language`, a category is named in it where it has that name. An empty list ' +
      'hides the section. Not cacheable here (`no-store`); the buyer app may keep it at most 60 ' +
      'seconds and shows no popular searches on any error.',
  })
  @ApiQuery({ name: 'language', required: false, description: 'A language code, e.g. fa.' })
  @ApiOkResponse({ description: '{ popular }' })
  @ApiServiceUnavailableResponse({ type: Object, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Query('language') language: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { language });
    this.#logger.log({
      msg: 'storefront.view-public-search-settings-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
