import { createHash } from 'node:crypto';
import { Controller, Get, Headers, Logger, Param, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Panel } from '@mondapac/translation-kit';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ReadPanelLanguages } from '../application/use-cases/read-panel-languages.use-case';
import { ReadPanelSignInTexts } from '../application/use-cases/read-panel-sign-in-texts.use-case';
import { ReadPanelTextsVersion } from '../application/use-cases/read-panel-texts-version.use-case';
import { ReadPanelTexts } from '../application/use-cases/read-panel-texts.use-case';
import { PANEL_SENSITIVE_RULES } from '../domain/panel-sensitive';
import { signInKeyPrefixes } from '../domain/panel-sign-in';
import { PANEL_DEFAULT_LANGUAGE } from '../domain/surfaces';
import { etagMatches } from './catalogue.controller';
import { fail, refusal } from './http-answers';
import { PanelTextLanguagesBody } from './panel-languages.dto';
import { CatalogueBody, CatalogueVersionBody } from './translations.dto';

// The texts a panel reads (ADR-0068 decision 3). The whole of them answers to the panel's own signed-in
// users only, and only their browser or the panel's server keeps a copy (`private`). The sign-in
// routes are public and hold the closed list of `domain/panel-sign-in.ts`, nothing else.

const ERROR = { type: Object };
const LANGUAGE = { name: 'language', description: 'A language published on the panel' };
const NOT_MODIFIED = { status: 304, description: 'If-None-Match names the current version' };
const NOT_FOUND = {
  ...ERROR,
  description: 'languages.not-found: English, or not published on the panel. Show English',
};
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };

/** Set on every answer of the signed-in routes, refusals included. */
function privateAnswer(response: Response, etag: string | null = null): void {
  response.setHeader('Cache-Control', 'private, no-cache');
  response.setHeader('Vary', 'X-Market-Id, Cookie');
  if (etag !== null) response.setHeader('ETag', etag);
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 8);
const SENSITIVE_RULES_TAG = digest(PANEL_SENSITIVE_RULES);

/**
 * The tag of a panel's texts: the language, the version and the rules of this release that decide which
 * texts are shown (the sensitive list; before sign-in, the closed list too). A release that changes the
 * rules alone moves the tag and not the version.
 */
export const panelTextsEtag = (language: string, version: number): string =>
  `"${language}.${String(version)}.${SENSITIVE_RULES_TAG}"`;

export const signInTextsEtag = (panel: Panel, language: string, version: number): string =>
  `"${language}.${String(version)}.${SENSITIVE_RULES_TAG}.${digest(signInKeyPrefixes(panel).join('\n'))}"`;

abstract class SignedInPanelTexts {
  readonly #logger = new Logger('PanelTextsController');

  constructor(
    private readonly texts: ReadPanelTexts,
    private readonly version: ReadPanelTextsVersion,
  ) {}

  protected async versionAnswer(
    context: CallContext,
    language: string,
    ifNoneMatch: string | undefined,
    response: Response,
  ): Promise<CatalogueVersionBody | undefined> {
    privateAnswer(response);
    const result = await this.version.execute(context, { language });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    if (result.value === null) throw fail(404, 'languages.not-found');
    const etag = panelTextsEtag(result.value.language, result.value.version);
    privateAnswer(response, etag);
    if (etagMatches(ifNoneMatch, etag)) {
      response.status(304);
      return undefined;
    }
    return result.value;
  }

  protected async textsAnswer(
    context: CallContext,
    language: string,
    ifNoneMatch: string | undefined,
    response: Response,
  ): Promise<CatalogueBody | undefined> {
    privateAnswer(response);
    if (ifNoneMatch !== undefined) {
      // A matching tag answers 304 from the cheap version read, without loading the texts.
      const head = await this.version.execute(context, { language });
      if (head.ok && head.value !== null) {
        const etag = panelTextsEtag(head.value.language, head.value.version);
        if (etagMatches(ifNoneMatch, etag)) {
          privateAnswer(response, etag);
          response.status(304);
          return undefined;
        }
      }
    }
    const result = await this.texts.execute(context, { language });
    this.#logger.log({
      msg: 'languages.read-panel-texts-route',
      outcome: result.ok ? (result.value === null ? 'not-found' : 'read') : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    if (result.value === null) throw fail(404, 'languages.not-found');
    privateAnswer(response, panelTextsEtag(result.value.language, result.value.version));
    return result.value;
  }
}

/** The texts of the admin panel, for its signed-in users. */
@ApiTags('languages')
@RoutePopulation('admin')
@ReadsSession()
@Controller('languages/admin/panel-texts')
export class AdminPanelTextsController extends SignedInPanelTexts {
  constructor(texts: ReadPanelTexts, version: ReadPanelTextsVersion) {
    super(texts, version);
  }

  @Get(':language/version')
  @ApiOperation({ summary: 'The version of the admin panel texts in a language (admin)' })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: CatalogueVersionBody })
  @ApiResponse(NOT_MODIFIED)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  versionOf(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.versionAnswer(context, language, ifNoneMatch, response);
  }

  @Get(':language')
  @ApiOperation({
    summary: 'The Reviewed texts of the admin panel in a language (admin)',
    description: 'Any signed-in admin. A key with no entry shows its English.',
  })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: CatalogueBody })
  @ApiResponse(NOT_MODIFIED)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  textsOf(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.textsAnswer(context, language, ifNoneMatch, response);
  }
}

/** The texts of the seller panel, for its signed-in users, approved or not. */
@ApiTags('languages')
@RoutePopulation('seller')
@ReadsSession()
@Controller('languages/seller/panel-texts')
export class SellerPanelTextsController extends SignedInPanelTexts {
  constructor(texts: ReadPanelTexts, version: ReadPanelTextsVersion) {
    super(texts, version);
  }

  @Get(':language/version')
  @ApiOperation({ summary: 'The version of the seller panel texts in a language (seller)' })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: CatalogueVersionBody })
  @ApiResponse(NOT_MODIFIED)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  versionOf(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.versionAnswer(context, language, ifNoneMatch, response);
  }

  @Get(':language')
  @ApiOperation({
    summary: 'The Reviewed texts of the seller panel in a language (seller)',
    description: 'Any signed-in seller account. A key with no entry shows its English.',
  })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: CatalogueBody })
  @ApiResponse(NOT_MODIFIED)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  textsOf(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.textsAnswer(context, language, ifNoneMatch, response);
  }
}

abstract class PublicSignInTexts {
  constructor(
    private readonly panel: Panel,
    private readonly languages: ReadPanelLanguages,
    private readonly texts: ReadPanelSignInTexts,
  ) {}

  protected async languagesAnswer(
    context: CallContext,
    response: Response,
  ): Promise<PanelTextLanguagesBody> {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Vary', 'X-Market-Id');
    const result = await this.languages.execute(context, { panel: this.panel });
    return { languages: result.ok ? [...result.value] : [PANEL_DEFAULT_LANGUAGE] };
  }

  protected async textsAnswer(
    context: CallContext,
    language: string,
    ifNoneMatch: string | undefined,
    response: Response,
  ): Promise<CatalogueBody | undefined> {
    response.setHeader('Cache-Control', 'no-cache');
    response.setHeader('Vary', 'X-Market-Id');
    const result = await this.texts.execute(context, { panel: this.panel, language });
    if (!result.ok || result.value === null) throw fail(404, 'languages.not-found');
    const etag = signInTextsEtag(this.panel, result.value.language, result.value.version);
    response.setHeader('ETag', etag);
    if (etagMatches(ifNoneMatch, etag)) {
      response.status(304);
      return undefined;
    }
    return result.value;
  }
}

/** What the admin panel shows before sign-in: its languages and the texts of those pages. Public. */
@ApiTags('languages')
@RoutePopulation('admin')
@RateLimit('public-catalogue')
@Controller('languages/admin/sign-in-texts')
export class AdminSignInTextsController extends PublicSignInTexts {
  constructor(languages: ReadPanelLanguages, texts: ReadPanelSignInTexts) {
    super('admin', languages, texts);
  }

  @Get()
  @ApiOperation({
    summary: 'The languages the admin panel offers (public)',
    description: 'No session needed. English alone when the store cannot be read.',
  })
  @ApiOkResponse({ type: PanelTextLanguagesBody })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'rate-limit.exceeded' })
  languagesOf(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    return this.languagesAnswer(context, response);
  }

  @Get(':language')
  @ApiOperation({
    summary: 'The Reviewed texts of the admin panel before sign-in (public)',
    description: 'No session needed. A closed list of texts; every other panel text is private.',
  })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: CatalogueBody })
  @ApiResponse(NOT_MODIFIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'rate-limit.exceeded' })
  textsOf(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.textsAnswer(context, language, ifNoneMatch, response);
  }
}

/** What the seller panel shows before sign-in: its languages and the texts of those pages. Public. */
@ApiTags('languages')
@RoutePopulation('seller')
@RateLimit('public-catalogue')
@Controller('languages/seller/sign-in-texts')
export class SellerSignInTextsController extends PublicSignInTexts {
  constructor(languages: ReadPanelLanguages, texts: ReadPanelSignInTexts) {
    super('seller', languages, texts);
  }

  @Get()
  @ApiOperation({
    summary: 'The languages the seller panel offers (public)',
    description: 'No session needed. English alone when the store cannot be read.',
  })
  @ApiOkResponse({ type: PanelTextLanguagesBody })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'rate-limit.exceeded' })
  languagesOf(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    return this.languagesAnswer(context, response);
  }

  @Get(':language')
  @ApiOperation({
    summary: 'The Reviewed texts of the seller panel before sign-in (public)',
    description: 'No session needed. A closed list of texts; every other panel text is private.',
  })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: CatalogueBody })
  @ApiResponse(NOT_MODIFIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'rate-limit.exceeded' })
  textsOf(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.textsAnswer(context, language, ifNoneMatch, response);
  }
}
