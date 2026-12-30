import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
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
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { AddLanguage } from '../application/use-cases/add-language.use-case';
import { PublishLanguage } from '../application/use-cases/publish-language.use-case';
import { RemoveLanguage } from '../application/use-cases/remove-language.use-case';
import { TurnOffLanguage } from '../application/use-cases/turn-off-language.use-case';
import { ViewLanguageHistory } from '../application/use-cases/view-language-history.use-case';
import { ViewMarketLanguages } from '../application/use-cases/view-market-languages.use-case';
import { LANGUAGES_PUBLISH_STEP_UP } from '../contracts/step-up';
import { LANGUAGE_SURFACES } from '../domain/surfaces';
import { closedBody, closedQuery, refusal } from './http-answers';
import {
  AddLanguageRequest,
  LanguageChangeBody,
  languageChangeBody,
  LanguageHistoryBody,
  languageHistoryBody,
  MarketLanguagesBody,
  marketLanguagesBody,
  PublishLanguageRequest,
  TurnOffLanguageRequest,
} from './languages.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const LANGUAGE = { name: 'language', description: 'A code of the supported-language registry' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const CHANGE_CONFLICT = {
  ...ERROR,
  description:
    'languages.conflict (a stale expectedVersion: reload) or languages.state-invalid (not ' +
    'allowed from the language state)',
};

/** Ids and codes only. */
function logRoute(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * Settings › Languages (ADR-0057; language module build phase 3): the Market's buyer languages,
 * their history, and the add, publish, turn-off and remove transitions. Admin only; every change
 * is refused in an acting-as session.
 */
@ApiTags('languages')
@RoutePopulation('admin')
@ReadsSession()
@Controller('languages/admin/languages')
export class AdminLanguagesController {
  readonly #logger = new Logger('AdminLanguagesController');

  constructor(
    private readonly viewLanguages: ViewMarketLanguages,
    private readonly viewHistory: ViewLanguageHistory,
    private readonly add: AddLanguage,
    private readonly publish: PublishLanguage,
    private readonly turnOff: TurnOffLanguage,
    private readonly remove: RemoveLanguage,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The buyer languages of the Market (admin)',
    description:
      'Needs languages.language.view. The default language first (always Published, version 0), ' +
      'then every added language with its state (draft, published or turned-off) and version, ' +
      'and the registry languages the Market may still add.',
  })
  @ApiOkResponse({ type: MarketLanguagesBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async languages(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewLanguages.execute(context, {});
    logRoute(
      this.#logger,
      'languages.view-market-languages-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return marketLanguagesBody(result.value);
  }

  @Get(':language/history')
  @ApiOperation({
    summary: 'The history of one buyer language of the Market (admin)',
    description:
      'Needs languages.language.view. The newest 100 changes first, removed Drafts included: ' +
      'from and to state, the turn-off reason, who and when. `surface` picks the site (the ' +
      'default) or one of the panels.',
  })
  @ApiParam(LANGUAGE)
  @ApiQuery({ name: 'surface', required: false, enum: LANGUAGE_SURFACES })
  @ApiOkResponse({ type: LanguageHistoryBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed (a language not in the registry, or an unknown surface)',
  })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async history(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedQuery(query, ['surface']);
    if (invalid !== null) throw invalid;
    const result = await this.viewHistory.execute(context, { language, surface: query.surface });
    logRoute(
      this.#logger,
      'languages.view-language-history-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return languageHistoryBody(result.value);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Add a buyer language to the Market as a Draft (admin)',
    description:
      'Needs the protected languages.language.manage; refused in an acting-as session. Only a ' +
      'registry language that is not the default and not added yet (409 languages.conflict). ' +
      'Audited, with a history row and the event languages.language-added.v1.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: AddLanguageRequest })
  @ApiOkResponse({ type: LanguageChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'languages.conflict' })
  async addLanguage(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['language']);
    if (invalid !== null) throw invalid;
    const { language } = body as { language?: unknown };
    const result = await this.add.execute(context, { language });
    logRoute(
      this.#logger,
      'languages.add-language-route',
      context,
      result.ok ? 'added' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return languageChangeBody(result.value);
  }

  @Post(':language/publish')
  @HttpCode(200)
  @RequiresStepUp(LANGUAGES_PUBLISH_STEP_UP)
  @ApiOperation({
    summary: 'Publish a buyer language of the Market (admin)',
    description:
      'Needs the protected languages.language.manage and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for languages.language.publish; without it 403 ' +
      'second-factor.required with details.actionKey); refused in an acting-as session. From ' +
      'draft or turned-off. The publish gate is checked again on the server: 409 ' +
      'languages.gate-not-ready with details.checksLeft, and no code is spent. Without a native ' +
      'review the request says so with withoutNativeReview (else 409 languages.native-review-missing), ' +
      'and the audit row keeps it. Audited, with a history row and the event languages.language-published.v1.',
  })
  @ApiHeader(CSRF)
  @ApiParam(LANGUAGE)
  @ApiBody({ type: PublishLanguageRequest })
  @ApiOkResponse({ type: LanguageChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
      'second-factor.enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'languages.conflict, languages.state-invalid, languages.gate-not-ready, ' +
      'languages.native-review-missing or languages.native-reviewer-cannot-publish',
  })
  async publishLanguage(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'withoutNativeReview']);
    if (invalid !== null) throw invalid;
    const { expectedVersion, withoutNativeReview } = body as Record<string, unknown>;
    const result = await this.publish.execute(context, {
      language,
      expectedVersion,
      withoutNativeReview,
    });
    logRoute(
      this.#logger,
      'languages.publish-language-route',
      context,
      result.ok ? 'published' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return languageChangeBody(result.value);
  }

  @Post(':language/turn-off')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn a published buyer language of the Market off (admin)',
    description:
      'Needs the protected languages.language.manage; no two-step code (owner decision of 5 Dec ' +
      '2026), a mandatory reason of 1 to 500 characters; refused in an acting-as session. Its ' +
      'buyers see the default language. Audited, with the reason on the history row and the ' +
      'event languages.language-turned-off.v1, which alerts the admins who manage languages.',
  })
  @ApiHeader(CSRF)
  @ApiParam(LANGUAGE)
  @ApiBody({ type: TurnOffLanguageRequest })
  @ApiOkResponse({ type: LanguageChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  @ApiConflictResponse(CHANGE_CONFLICT)
  async turnOffLanguage(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'reason']);
    if (invalid !== null) throw invalid;
    const { expectedVersion, reason } = body as { expectedVersion?: unknown; reason?: unknown };
    const result = await this.turnOff.execute(context, { language, expectedVersion, reason });
    logRoute(
      this.#logger,
      'languages.turn-off-language-route',
      context,
      result.ok ? 'turned-off' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return languageChangeBody(result.value);
  }

  @Post(':language/remove')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Remove a Draft buyer language that was never published (admin)',
    description:
      'Needs the protected languages.language.manage; refused in an acting-as session. Only a ' +
      'Draft never published (else 409 languages.state-invalid); its history stays. Audited, ' +
      'with a history row and the event languages.language-removed.v1.',
  })
  @ApiHeader(CSRF)
  @ApiParam(LANGUAGE)
  @ApiBody({ type: PublishLanguageRequest })
  @ApiOkResponse({ type: LanguageChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  @ApiConflictResponse(CHANGE_CONFLICT)
  async removeLanguage(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    const { expectedVersion } = body as { expectedVersion?: unknown };
    const result = await this.remove.execute(context, { language, expectedVersion });
    logRoute(
      this.#logger,
      'languages.remove-language-route',
      context,
      result.ok ? 'removed' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return languageChangeBody(result.value);
  }
}
