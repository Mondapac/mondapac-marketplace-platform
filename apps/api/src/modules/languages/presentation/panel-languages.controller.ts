import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { MarkPanelPagesSeen } from '../application/use-cases/mark-panel-pages-seen.use-case';
import { PublishPanelLanguage } from '../application/use-cases/publish-panel-language.use-case';
import { TurnOffPanelLanguage } from '../application/use-cases/turn-off-panel-language.use-case';
import { ViewLanguageSurfaces } from '../application/use-cases/view-language-surfaces.use-case';
import { ViewPanelLanguageGate } from '../application/use-cases/view-panel-language-gate.use-case';
import { LANGUAGES_PUBLISH_STEP_UP } from '../contracts/step-up';
import { PANEL_SURFACES } from '../domain/surfaces';
import { closedBody, refusal } from './http-answers';
import { PublishLanguageRequest, TurnOffLanguageRequest } from './languages.dto';
import {
  LanguageSurfacesBody,
  languageSurfacesBody,
  PagesSeenRequest,
  PanelLanguageBody,
  panelLanguageBody,
  PanelLanguageGateBody,
  panelLanguageGateBody,
} from './panel-languages.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const LANGUAGE = { name: 'language', description: 'An added language; never English' };
const SURFACE = { name: 'surface', enum: PANEL_SURFACES };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const NOT_FOUND = { ...ERROR, description: 'languages.not-found: the Market did not add it' };

/**
 * Settings › Languages for the panels (ADR-0068 decision 4): the state of every language on the site,
 * the seller panel and the admin panel, and the gate, "pages seen", publish and turn-off of one
 * language on one panel. Admin only; every change is refused in an acting-as session.
 */
@ApiTags('languages')
@RoutePopulation('admin')
@ReadsSession()
@Controller('languages/admin')
export class AdminPanelLanguagesController {
  readonly #logger = new Logger('AdminPanelLanguagesController');

  constructor(
    private readonly surfaces: ViewLanguageSurfaces,
    private readonly gate: ViewPanelLanguageGate,
    private readonly seen: MarkPanelPagesSeen,
    private readonly publish: PublishPanelLanguage,
    private readonly turnOff: TurnOffPanelLanguage,
  ) {}

  @Get('language-surfaces')
  @ApiOperation({
    summary: 'The languages of the Market on the site and on both panels (admin)',
    description:
      'Needs languages.language.view. Every added language but the default of the site, with its ' +
      'state, version and the publish checks left on each surface.',
  })
  @ApiOkResponse({ type: LanguageSurfacesBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async languageSurfaces(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return languageSurfacesBody(
      this.#answer('surfaces', context, await this.surfaces.execute(context, {})),
    );
  }

  @Get('languages/:language/panels/:surface/gate')
  @ApiOperation({
    summary: 'The publish gate of a language on one panel (admin)',
    description:
      'Needs languages.language.view. Three checks: every text of the panel Reviewed, its ' +
      'sensitive texts approved by a second person, and its pages seen in this language.',
  })
  @ApiParam(LANGUAGE)
  @ApiParam(SURFACE)
  @ApiOkResponse({ type: PanelLanguageGateBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  async panelGate(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Param('surface') surface: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return panelLanguageGateBody(
      this.#answer('gate', context, await this.gate.execute(context, { language, surface })),
    );
  }

  @Post('languages/:language/panels/:surface/pages-seen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Tick "pages seen in this language" for a panel, or take it back (admin)',
    description:
      'Needs the protected languages.language.manage; refused in an acting-as session and while ' +
      'the language is published on the panel (409 languages.state-invalid). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(LANGUAGE)
  @ApiParam(SURFACE)
  @ApiBody({ type: PagesSeenRequest })
  @ApiOkResponse({ type: PanelLanguageBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'languages.conflict (reload) or languages.state-invalid',
  })
  async pagesSeen(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Param('surface') surface: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['seen', 'expectedVersion']);
    if (invalid !== null) throw invalid;
    const { seen, expectedVersion } = body as Record<string, unknown>;
    const input = { language, surface, seen, expectedVersion };
    return panelLanguageBody(
      this.#answer('pages-seen', context, await this.seen.execute(context, input)),
    );
  }

  @Post('languages/:language/panels/:surface/publish')
  @HttpCode(200)
  @RequiresStepUp(LANGUAGES_PUBLISH_STEP_UP)
  @ApiOperation({
    summary: 'Publish a language on one panel (admin)',
    description:
      'Needs the protected languages.language.manage and a fresh two-step proof of this admin for ' +
      'languages.language.publish; refused in an acting-as session. The gate of the panel is ' +
      'checked again on the server: 409 languages.gate-not-ready with details.checksLeft, and no ' +
      'code is spent. Audited, with a history row and languages.panel-language-published.v1.',
  })
  @ApiHeader(CSRF)
  @ApiParam(LANGUAGE)
  @ApiParam(SURFACE)
  @ApiBody({ type: PublishLanguageRequest })
  @ApiOkResponse({ type: PanelLanguageBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
      'second-factor.enrolment-required',
  })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'languages.conflict, languages.state-invalid or languages.gate-not-ready',
  })
  async publishOnPanel(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Param('surface') surface: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    const { expectedVersion } = body as Record<string, unknown>;
    const input = { language, surface, expectedVersion };
    return panelLanguageBody(
      this.#answer('publish', context, await this.publish.execute(context, input)),
    );
  }

  @Post('languages/:language/panels/:surface/turn-off')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn a language off on one panel (admin)',
    description:
      'Needs the protected languages.language.manage and a reason of 1 to 500 characters; no ' +
      'two-step code; refused in an acting-as session. The users of the panel see English and ' +
      'keep their choice. The pages must be seen again before the next publish. Audited, with ' +
      'the reason on the history row and languages.panel-language-turned-off.v1.',
  })
  @ApiHeader(CSRF)
  @ApiParam(LANGUAGE)
  @ApiParam(SURFACE)
  @ApiBody({ type: TurnOffLanguageRequest })
  @ApiOkResponse({ type: PanelLanguageBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'languages.conflict (reload) or languages.state-invalid',
  })
  async turnOffOnPanel(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Param('surface') surface: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'reason']);
    if (invalid !== null) throw invalid;
    const { expectedVersion, reason } = body as Record<string, unknown>;
    const input = { language, surface, expectedVersion, reason };
    return panelLanguageBody(
      this.#answer('turn-off', context, await this.turnOff.execute(context, input)),
    );
  }

  /** The value of an answer, or its refusal thrown; logs codes only. */
  #answer<T>(
    route: string,
    context: CallContext,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
  ): T {
    this.#logger.log({
      msg: `languages.panel-${route}-route`,
      outcome: result.ok ? 'done' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
