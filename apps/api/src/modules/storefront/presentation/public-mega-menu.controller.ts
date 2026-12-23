import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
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
import { ViewPublicStorefrontMegaMenu } from '../application/use-cases/view-public-mega-menu.use-case';
import { refusal } from './http-answers';

/** The mega menu of a page of the buyer site, for the buyer app. No session is read. */
@ApiTags('storefront')
@RoutePopulation('customer')
@Controller('storefront/mega-menu')
export class PublicMegaMenuController {
  readonly #logger = new Logger('PublicMegaMenuController');

  constructor(private readonly view: ViewPublicStorefrontMegaMenu) {}

  @Get()
  // One call per page view, from a server memory: the profile of the showcases read.
  @RateLimit('public-showcases')
  @ApiOperation({
    summary: 'The mega menu of a page (public)',
    description:
      'No session needed. The published mega menu that the page at `path` shows, or `menu: null` ' +
      'for no bar (switched off, "No mega menu", checkout, nothing live). An unknown or not ' +
      'published record gives the default menu. Only live entries are answered, each with its ' +
      'final `href`; `external` leaves the site and `newTab` opens a new tab (with ' +
      '`rel="noopener noreferrer"`). A label the admin left empty is the live name. With a ' +
      'Published `language`, each text with a Reviewed translation answers it (`menu.language` ' +
      'names it). `variesByPage: false` says that every page but checkout shows this same answer ' +
      'now. Not cacheable here (`no-store`); the buyer app keeps an answer at most 45 seconds and ' +
      'draws no bar on any error.',
  })
  @ApiQuery({
    name: 'path',
    description: 'The address of the page without its query, e.g. /c/meat. At most 300 characters.',
  })
  @ApiQuery({ name: 'language', required: false, description: 'A language code, e.g. fa.' })
  @ApiOkResponse({
    description: '{ menu: { id, version, language, items } or null, variesByPage }',
  })
  @ApiBadRequestResponse({ type: Object, description: 'validation.failed' })
  @ApiServiceUnavailableResponse({ type: Object, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Query('path') path: unknown,
    @Query('language') language: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { path, language });
    // The path is never logged: an address may hold a buyer's token.
    this.#logger.log({
      msg: 'storefront.view-public-mega-menu-route',
      outcome: result.ok ? (result.value.menu === null ? 'none' : 'read') : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
