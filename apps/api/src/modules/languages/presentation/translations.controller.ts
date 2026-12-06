import { Body, Controller, Get, HttpCode, Logger, Post, Query, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ApproveTranslation } from '../application/use-cases/approve-translation.use-case';
import { ListTranslations } from '../application/use-cases/list-translations.use-case';
import { ListTranslationsToApprove } from '../application/use-cases/list-translations-to-approve.use-case';
import { SaveTranslation } from '../application/use-cases/save-translation.use-case';
import { ViewTranslationCoverage } from '../application/use-cases/view-translation-coverage.use-case';
import { closedBody, closedQuery, refusal } from './http-answers';
import {
  ApproveTranslationRequest,
  coverageBody,
  listBody,
  LIST_QUERY_KEYS,
  listInput,
  rowResultBody,
  SaveTranslationRequest,
  TranslationCoverageBody,
  TranslationListBody,
  TranslationRowResultBody,
} from './translations.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };

function logRoute(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * The translation store for the admin panel (ADR-0057 decisions 8 and 9; language module build
 * phase 5): the keys of a language with their translations, the coverage of every added language,
 * and the save and approve writes. Admin only; every write is refused in an acting-as session.
 */
@ApiTags('languages')
@RoutePopulation('admin')
@ReadsSession()
@Controller('languages/admin/translations')
export class AdminTranslationsController {
  readonly #logger = new Logger('AdminTranslationsController');

  constructor(
    private readonly list: ListTranslations,
    private readonly toApprove: ListTranslationsToApprove,
    private readonly coverage: ViewTranslationCoverage,
    private readonly save: SaveTranslation,
    private readonly approve: ApproveTranslation,
  ) {}

  @Get('coverage')
  @ApiOperation({
    summary: 'How much of each added language is translated (admin)',
    description:
      'Needs languages.language.view. Per added language: the active keys, the count per status ' +
      '(reviewed, needs-approval, draft, changed, missing) and the whole percent Reviewed.',
  })
  @ApiOkResponse({ type: TranslationCoverageBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async coverageOfLanguages(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.coverage.execute(context, {});
    logRoute(
      this.#logger,
      'languages.view-translation-coverage-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return coverageBody(result.value);
  }

  @Get('to-approve')
  @ApiOperation({
    summary: 'The texts that wait for a second person (admin)',
    description:
      'Needs languages.translation.approve. The same list as GET /languages/admin/translations, ' +
      'fixed to the texts with status needs-approval.',
  })
  @ApiOkResponse({ type: TranslationListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async listToApprove(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const unknownQuery = closedQuery(query, LIST_QUERY_KEYS);
    if (unknownQuery !== null) throw unknownQuery;
    const result = await this.toApprove.execute(context, listInput(query));
    logRoute(
      this.#logger,
      'languages.list-translations-to-approve-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return listBody(result.value);
  }

  @Get()
  @ApiOperation({
    summary: 'The keys of one language with English, translation and status (admin)',
    description:
      'Needs languages.translation.edit. Query: language (required, not the default language), ' +
      'status (comma list of missing, draft, reviewed, needs-approval, changed, obsolete), area, ' +
      'search (key, English or translation), mine=true (my edits), sort (key or updated), page, ' +
      'pageSize (1 to 200, default 50). counts holds every status over all active keys.',
  })
  @ApiOkResponse({ type: TranslationListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async translations(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const unknownQuery = closedQuery(query, LIST_QUERY_KEYS);
    if (unknownQuery !== null) throw unknownQuery;
    const result = await this.list.execute(context, listInput(query));
    logRoute(
      this.#logger,
      'languages.list-translations-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return listBody(result.value);
  }

  @Post('save')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the translation of one key (admin)',
    description:
      'Needs languages.translation.edit; refused in an acting-as session. The checks run first ' +
      '(ICU placeholders, select branches, plural forms of the language, the English rich tags, no ' +
      'other HTML, control or bidi-control characters, the claim check): a refused text answers ' +
      '422 translations.rejected with details.problems (codes and names, never the text). A ' +
      'passing text is Reviewed at once, or Needs approval when it holds a claim word or belongs to ' +
      'a legal page, or Draft with asDraft. A stale expectedVersion is 409 translations.conflict.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SaveTranslationRequest })
  @ApiOkResponse({ type: TranslationRowResultBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'languages.not-found or translations.key-not-found',
  })
  @ApiConflictResponse({ ...ERROR, description: 'translations.conflict' })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'translations.rejected (details.problems)',
  })
  async saveTranslation(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, [
      'language',
      'key',
      'text',
      'asDraft',
      'expectedVersion',
    ]);
    if (invalid !== null) throw invalid;
    const result = await this.save.execute(context, body as Record<string, unknown>);
    logRoute(
      this.#logger,
      'languages.save-translation-route',
      context,
      result.ok ? 'saved' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return rowResultBody(result.value);
  }

  @Post('approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve a sensitive translation written by someone else (admin)',
    description:
      'Needs languages.translation.approve; refused in an acting-as session. Only a text with ' +
      'status needs-approval (409 translations.not-awaiting-approval); never the author ' +
      '(409 translations.own-text). The checks run again. The text reaches buyers within seconds.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ApproveTranslationRequest })
  @ApiOkResponse({ type: TranslationRowResultBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'translations.key-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'translations.conflict, translations.not-awaiting-approval or translations.own-text',
  })
  async approveTranslation(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['language', 'key', 'expectedVersion']);
    if (invalid !== null) throw invalid;
    const result = await this.approve.execute(context, body as Record<string, unknown>);
    logRoute(
      this.#logger,
      'languages.approve-translation-route',
      context,
      result.ok ? 'approved' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return rowResultBody(result.value);
  }
}
