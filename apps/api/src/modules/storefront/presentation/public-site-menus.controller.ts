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
import { ViewPublicStorefrontSiteMenus } from '../application/use-cases/view-public-site-menus.use-case';
import { refusal } from './http-answers';

/** The left menu and the Browse menu the buyer site draws, for the buyer app. No session is read. */
@ApiTags('storefront')
@RoutePopulation('customer')
@Controller('storefront/menus')
export class PublicSiteMenusController {
  readonly #logger = new Logger('PublicSiteMenusController');

  constructor(private readonly view: ViewPublicStorefrontSiteMenus) {}

  @Get()
  // One call per page view, from the shell's server read: the profile of the footer read.
  @RateLimit('public-catalogue')
  @ApiOperation({
    summary: 'The left menu and the Browse menu (public)',
    description:
      'No session needed. What is published of both menus (version 0: the default menu). ' +
      '`left`: { version, links, showMoreAfter }; `browse`: { version, shortcuts, categories: ' +
      '{ automatic, items } }. Only shown entries whose target is live are answered, each link ' +
      'with its final `href`; `external` leaves the site and `newTab` opens a new tab (with ' +
      '`rel="noopener noreferrer"`). `ownName` says the admin wrote no label: `label` is then the ' +
      'live name. `showMoreAfter` counts the links above "Show more", or is null. `automatic` ' +
      'means every top category (the admin chose so, or none of the chosen ones is live). With a ' +
      'Published `language`, each label with a Reviewed translation answers it (`language` names ' +
      'it). Not cacheable here (`no-store`); the buyer app keeps an answer at most 45 seconds, and ' +
      'on any error shows its usual links and the top categories.',
  })
  @ApiQuery({ name: 'language', required: false, description: 'A language code, e.g. fa.' })
  @ApiOkResponse({ description: '{ language, left, browse }' })
  @ApiServiceUnavailableResponse({ type: Object, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Query('language') language: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { language });
    this.#logger.log({
      msg: 'storefront.view-public-site-menus-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
