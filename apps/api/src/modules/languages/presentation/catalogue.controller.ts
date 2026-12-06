import { Controller, Get, Logger, Param, Res } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { ReadCatalogueVersion } from '../application/use-cases/read-catalogue-version.use-case';
import { ReadTranslationCatalogue } from '../application/use-cases/read-translation-catalogue.use-case';
import { fail } from './http-answers';
import { CatalogueBody, CatalogueVersionBody } from './translations.dto';

const LANGUAGE = { name: 'language', description: 'A published language of the Market' };
const ERROR = { type: Object };

/**
 * The published translation catalogue for the buyer site (ADR-0057 decision 10): the version alone,
 * and the Reviewed texts with it. No session is read; the Market is the request's. A language that
 * is the Market default, or is not Published, answers 404 `languages.not-found` (the site then
 * shows the default language). `no-store` until build phase 8 sets the site's caching.
 */
@ApiTags('languages')
@RoutePopulation('customer')
@Controller('languages/catalogue')
export class PublicCatalogueController {
  readonly #logger = new Logger('PublicCatalogueController');

  constructor(
    private readonly catalogue: ReadTranslationCatalogue,
    private readonly version: ReadCatalogueVersion,
  ) {}

  @Get(':language/version')
  @ApiOperation({
    summary: 'The catalogue version of a published language (public)',
    description:
      'No session needed. Moves when a Reviewed text changes; changes seconds apart share one version.',
  })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: CatalogueVersionBody })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  async versionOf(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.version.execute(context, { language });
    const value = result.ok ? result.value : null;
    this.#logger.log({
      msg: 'languages.read-catalogue-version-route',
      outcome: value === null ? 'not-found' : 'read',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (value === null) throw fail(404, 'languages.not-found');
    return value;
  }

  @Get(':language')
  @ApiOperation({
    summary: 'The Reviewed texts of a published language (public)',
    description:
      'No session needed. Keys with no entry show their English. Escaped by the site, never rendered as HTML.',
  })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: CatalogueBody })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  async catalogueOf(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.catalogue.execute(context, { language });
    const value = result.ok ? result.value : null;
    this.#logger.log({
      msg: 'languages.read-translation-catalogue-route',
      outcome: value === null ? 'not-found' : 'read',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (value === null) throw fail(404, 'languages.not-found');
    return value;
  }
}
