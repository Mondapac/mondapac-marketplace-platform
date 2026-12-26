import { Controller, Get, Headers, Logger, Param, Res } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ReadMarketLanguages } from '../application/use-cases/read-market-languages.use-case';
import { ReadCatalogueVersion } from '../application/use-cases/read-catalogue-version.use-case';
import { ReadTranslationCatalogue } from '../application/use-cases/read-translation-catalogue.use-case';
import { fail } from './http-answers';
import { CatalogueBody, CatalogueLanguagesBody, CatalogueVersionBody } from './translations.dto';

const LANGUAGE = { name: 'language', description: 'A published language of the Market' };
const ERROR = { type: Object };

/**
 * The validator of a catalogue answer (ADR-0057 decision 10): `<language>.<version>`. A version
 * names the Reviewed texts exactly, so the tag is a strong ETag. It carries no secret.
 */
export const catalogueEtag = (language: string, version: number): string =>
  `"${language}.${String(version)}"`;

/** True when an `If-None-Match` header holds the tag (a list, `*` and weak forms included). */
export function etagMatches(header: string | undefined, tag: string): boolean {
  if (header === undefined) return false;
  const wanted = tag;
  return header
    .split(',')
    .map((part) => part.trim().replace(/^W\//u, ''))
    .some((part) => part === '*' || part === wanted);
}

/** Set on every answer: revalidated each time, and a cache keeps one copy per Market. */
function setValidation(response: Response, etag: string | null): void {
  response.setHeader('Cache-Control', 'no-cache');
  response.setHeader('Vary', 'X-Market-Id');
  if (etag !== null) response.setHeader('ETag', etag);
}

/**
 * The published translation catalogue for the buyer site (ADR-0057 decision 10): the version alone,
 * and the Reviewed texts with it. No session is read; the Market is the request's. A language that
 * is the Market default, or is not Published, answers 404 `languages.not-found` (the site then
 * shows the default language). Every answer carries a strong ETag of `<language>.<version>` and
 * `Cache-Control: no-cache` (a copy is always revalidated, so turning a language off reaches every
 * cache at once); `If-None-Match` of the current version answers 304 without reading the texts.
 * In its own rate-limit class (`public-catalogue`, Market `requestLimits.publicCataloguePerMinute`).
 */
@ApiTags('languages')
@RoutePopulation('customer')
@RateLimit('public-catalogue')
@Controller('languages/catalogue')
export class PublicCatalogueController {
  readonly #logger = new Logger('PublicCatalogueController');

  constructor(
    private readonly catalogue: ReadTranslationCatalogue,
    private readonly version: ReadCatalogueVersion,
    private readonly marketLanguages: ReadMarketLanguages,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The languages the buyer site may show in this Market (public)',
    description:
      'No session needed. The default language first, then the Published ones; the default alone when the store cannot be read.',
  })
  @ApiOkResponse({ type: CatalogueLanguagesBody })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'rate-limit.exceeded' })
  async languagesOf(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Vary', 'X-Market-Id');
    const result = await this.marketLanguages.execute(context, { scope: 'published' });
    const languages = result.ok ? result.value : [];
    return { languages: [...languages] };
  }

  @Get(':language/version')
  @ApiOperation({
    summary: 'The catalogue version of a published language (public)',
    description:
      'No session needed. Moves when a Reviewed text changes; changes seconds apart share one version.',
  })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: CatalogueVersionBody })
  @ApiResponse({ status: 304, description: 'If-None-Match names the current version' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  async versionOf(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    setValidation(response, null);
    const result = await this.version.execute(context, { language });
    const value = result.ok ? result.value : null;
    this.#logger.log({
      msg: 'languages.read-catalogue-version-route',
      outcome: value === null ? 'not-found' : 'read',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (value === null) throw fail(404, 'languages.not-found');
    const etag = catalogueEtag(value.language, value.version);
    setValidation(response, etag);
    if (etagMatches(ifNoneMatch, etag)) {
      response.status(304);
      return undefined;
    }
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
  @ApiResponse({ status: 304, description: 'If-None-Match names the current version' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  async catalogueOf(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    setValidation(response, null);
    if (ifNoneMatch !== undefined) {
      // A matching tag answers 304 from the cheap version read, without loading the texts.
      const current = await this.version.execute(context, { language });
      const head = current.ok ? current.value : null;
      if (head !== null) {
        const tag = catalogueEtag(head.language, head.version);
        if (etagMatches(ifNoneMatch, tag)) {
          setValidation(response, tag);
          response.status(304);
          return undefined;
        }
      }
    }
    const result = await this.catalogue.execute(context, { language });
    const value = result.ok ? result.value : null;
    this.#logger.log({
      msg: 'languages.read-translation-catalogue-route',
      outcome: value === null ? 'not-found' : 'read',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (value === null) throw fail(404, 'languages.not-found');
    setValidation(response, catalogueEtag(value.language, value.version));
    // `follows` is for the mails of the platform only.
    return { language: value.language, version: value.version, messages: value.messages };
  }
}
