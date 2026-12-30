import { Body, Controller, Get, HttpCode, Logger, Post, Query, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiUnsupportedMediaTypeResponse,
  ApiQuery,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { XLSX_CONTENT_TYPE } from '../../../platform/list-export';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ApproveAiDrafts } from '../application/use-cases/approve-ai-drafts.use-case';
import { MarkHumanReviewed } from '../application/use-cases/mark-human-reviewed.use-case';
import { ListAiDraftParts } from '../application/use-cases/list-ai-draft-parts.use-case';
import { SampleAiDrafts } from '../application/use-cases/sample-ai-drafts.use-case';
import { ApproveTranslation } from '../application/use-cases/approve-translation.use-case';
import { ExportTranslations } from '../application/use-cases/export-translations.use-case';
import { ImportTranslations } from '../application/use-cases/import-translations.use-case';
import { ListTranslationFileParts } from '../application/use-cases/list-translation-file-parts.use-case';
import { ListTranslations } from '../application/use-cases/list-translations.use-case';
import { ListTranslationsToApprove } from '../application/use-cases/list-translations-to-approve.use-case';
import { SaveTranslation } from '../application/use-cases/save-translation.use-case';
import { ViewTranslationCoverage } from '../application/use-cases/view-translation-coverage.use-case';
import { KEY_KINDS } from '../domain/translation';
import { closedBody, closedQuery, refusal } from './http-answers';
import {
  AiDraftPartsBody,
  aiDraftPartsBody,
  AiDraftSampleBody,
  aiDraftSampleBody,
  AiDraftsApprovedBody,
  ApproveAiDraftsRequest,
  ApproveTranslationRequest,
  approvedBody,
  coverageBody,
  exportInput,
  filePartsBody,
  ImportTranslationsRequest,
  TranslationFilePartsBody,
  TranslationImportReportBody,
  listBody,
  LIST_QUERY_KEYS,
  listInput,
  rowResultBody,
  HumanReviewedBody,
  MarkHumanReviewedRequest,
  SaveTranslationRequest,
  TranslationCoverageBody,
  TranslationListBody,
  TranslationRowResultBody,
  TranslationsApprovedBody,
} from './translations.dto';

/** The upload arrives as bytes (its body parser takes the larger limit); the JSON is read here. */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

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
    private readonly markReviewed: MarkHumanReviewed,
    private readonly fileParts: ListTranslationFileParts,
    private readonly exportFile: ExportTranslations,
    private readonly importFile: ImportTranslations,
    private readonly aiDraftParts: ListAiDraftParts,
    private readonly aiDraftSample: SampleAiDrafts,
    private readonly approveDrafts: ApproveAiDrafts,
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

  @Get('file-parts')
  @ApiOperation({
    summary: 'The parts a translator file can be made for (admin)',
    description:
      'Needs languages.translation.edit. Per kind (where the text is shown) and area: how many ' +
      'active texts it holds. maxRows is the most one file takes.',
  })
  @ApiOkResponse({ type: TranslationFilePartsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async listFileParts(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TranslationFilePartsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.fileParts.execute(context, {});
    logRoute(
      this.#logger,
      'languages.list-translation-file-parts-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return filePartsBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    summary: 'Download a translator file of one language (admin)',
    description:
      'Needs languages.translation.edit. Query: language (required, not the default language), ' +
      'kind and area (one part of the texts; all of them when left out), humanReview=true (only the ' +
      'texts that need human review) and part (which file, from ' +
      '1). A file holds at most 5,000 texts: a larger choice without part is batch.too-large. ' +
      'An XLSX attachment: a sheet named after the language with one row per active key (columns ' +
      '# Type Key English Notes <Language> Fingerprint Status Version), then a Read me sheet. Every cell is ' +
      'text; a text that a spreadsheet would run as a formula starts with a quote that the import ' +
      'takes off.',
  })
  @ApiQuery({ name: 'language', required: true })
  @ApiQuery({ name: 'kind', required: false, enum: KEY_KINDS })
  @ApiQuery({ name: 'area', required: false })
  @ApiQuery({ name: 'humanReview', required: false, enum: ['true'] })
  @ApiQuery({ name: 'part', required: false })
  @ApiOkResponse({ description: 'An .xlsx file, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  async downloadFile(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const unknownQuery = closedQuery(query, ['language', 'kind', 'area', 'humanReview', 'part']);
    const result =
      unknownQuery === null ? await this.exportFile.execute(context, exportInput(query)) : null;
    logRoute(
      this.#logger,
      'languages.export-translations-route',
      context,
      result === null ? 'validation.failed' : result.ok ? 'exported' : result.error.code,
    );
    if (unknownQuery !== null || result === null || !result.ok) {
      const error =
        unknownQuery ??
        (result !== null && !result.ok ? refusal(result.error, context, this.#logger) : null);
      response
        .status(error?.getStatus() ?? 500)
        .setHeader('Cache-Control', 'no-store')
        .json(error?.getResponse() ?? { statusCode: 500, code: 'internal' });
      return;
    }
    response
      .status(200)
      .setHeader('Content-Type', XLSX_CONTENT_TYPE)
      .setHeader('Content-Disposition', `attachment; filename="${result.value.filename}"`)
      .setHeader('Cache-Control', 'no-store')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .send(Buffer.from(result.value.bytes));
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
      'other HTML, control or bidi-control characters, the claim check, and for an email no ' +
      'address, code or password that the English does not have): a refused text answers ' +
      '422 translations.rejected with details.problems (codes and names, never the text). A ' +
      'passing text is Reviewed at once, or Needs approval when it holds a claim word or is a ' +
      'protected text of an email, ' +
      'or Draft with asDraft. A stale expectedVersion is 409 translations.conflict; ' +
      'the words of an AI draft that nobody approved are 409 translations.ai-draft (approve it).',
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
  @ApiConflictResponse({
    ...ERROR,
    description: 'translations.conflict or translations.ai-draft',
  })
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
    summary: 'Approve a sensitive translation written by someone else, or an AI draft (admin)',
    description:
      'Needs languages.translation.approve; refused in an acting-as session. Only an AI draft or a ' +
      'text with status needs-approval (409 translations.not-awaiting-approval); never the author ' +
      '(409 translations.own-text). The checks run again. The text reaches buyers within seconds. With keys, all texts of one row ' +
      'of the list (the same English, the same translation) are approved together or not at all. A ' +
      'protected text of an email (a security email, a locked sentence) also needs a two-step code ' +
      'for the action languages.mail-translation.approve: 403 second-factor.required then ' +
      'names the subject that the code must be for (details.subject), one for all the keys.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ApproveTranslationRequest })
  @ApiOkResponse({ type: TranslationsApprovedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, or second-factor.required and second-factor.enrolment-required (details.actionKey, details.subject)',
  })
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
    const invalid = closedBody(request, body, ['language', 'key', 'expectedVersion', 'keys']);
    if (invalid !== null) throw invalid;
    const result = await this.approve.execute(context, body as Record<string, unknown>);
    logRoute(
      this.#logger,
      'languages.approve-translation-route',
      context,
      result.ok ? 'approved' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return approvedBody(result.value);
  }

  @Post('human-reviewed')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark texts as reviewed by a person (admin)',
    description:
      'Needs languages.translation.approve; refused in an acting-as session. Takes the flag Needs ' +
      'human review off the texts of these keys, at the versions that were read. The words, the status ' +
      'and the version stay. A text that changed meanwhile, or has no flag, is counted as skipped.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: MarkHumanReviewedRequest })
  @ApiOkResponse({ type: HumanReviewedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'translations.key-not-found' })
  async markHumanReviewed(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<HumanReviewedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['language', 'keys']);
    if (invalid !== null) throw invalid;
    const result = await this.markReviewed.execute(context, body as Record<string, unknown>);
    const outcome = result.ok ? 'marked' : result.error.code;
    logRoute(this.#logger, 'languages.mark-human-reviewed-route', context, outcome);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { ...result.value };
  }

  @Get('ai-draft-parts')
  @ApiOperation({
    summary: 'The places and areas that hold AI drafts of a language (admin)',
    description:
      'Needs languages.translation.approve. Query: language. Per place (site, email, page, admin or ' +
      'seller) and area: how many AI drafts there are.',
  })
  @ApiQuery({ name: 'language', required: true })
  @ApiOkResponse({ type: AiDraftPartsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async listAiDraftParts(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AiDraftPartsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const unknownQuery = closedQuery(query, ['language']);
    if (unknownQuery !== null) throw unknownQuery;
    const result = await this.aiDraftParts.execute(context, query);
    const outcome = result.ok ? 'read' : result.error.code;
    logRoute(this.#logger, 'languages.list-ai-draft-parts-route', context, outcome);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return aiDraftPartsBody(result.value);
  }

  @Get('ai-draft-sample')
  @ApiOperation({
    summary: 'A sample of the AI drafts one approval takes (admin)',
    description:
      'Needs languages.translation.approve. Query: language, kind (absent: every place) and area ' +
      '(absent: all of the place). At most 5,000 drafts, how many of them are doubtful or about money, ' +
      'certificates or deleting, and 20 of them to read. The digest names exactly these texts at their versions.',
  })
  @ApiQuery({ name: 'language', required: true })
  @ApiQuery({ name: 'kind', required: false, enum: KEY_KINDS })
  @ApiQuery({ name: 'area', required: false })
  @ApiOkResponse({ type: AiDraftSampleBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async readAiDraftSample(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AiDraftSampleBody> {
    response.setHeader('Cache-Control', 'no-store');
    const unknownQuery = closedQuery(query, ['language', 'kind', 'area']);
    if (unknownQuery !== null) throw unknownQuery;
    const result = await this.aiDraftSample.execute(context, query);
    const outcome = result.ok ? 'read' : result.error.code;
    logRoute(this.#logger, 'languages.sample-ai-drafts-route', context, outcome);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return aiDraftSampleBody(result.value);
  }

  @Post('approve-ai-drafts')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve the AI drafts of a language, a place or an area together (admin)',
    description:
      'Needs languages.translation.approve; refused in an acting-as session. Only the texts that the ' +
      'digest of the sample names: when one of them changed, or another joined, nothing is approved (409 ' +
      'translations.conflict). The checks run again. A text that needs two people then ' +
      'waits for the second. Protected texts of the emails take a two-step code for the action ' +
      'languages.mail-translation.approve: 403 second-factor.required names its subject, and nothing is ' +
      'approved without it.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ApproveAiDraftsRequest })
  @ApiOkResponse({ type: AiDraftsApprovedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'translations.conflict' })
  async approveAiDrafts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AiDraftsApprovedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['language', 'kind', 'area', 'digest']);
    if (invalid !== null) throw invalid;
    const result = await this.approveDrafts.execute(context, body as Record<string, unknown>);
    const outcome = result.ok ? 'approved' : result.error.code;
    logRoute(this.#logger, 'languages.approve-ai-drafts-route', context, outcome);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { ...result.value };
  }

  @Post('import')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Apply the translator file to a language, or only check it (admin)',
    description:
      'Needs languages.translation.edit; refused in an acting-as session. `data` is the XLSX file ' +
      'as base64 (at most 10 MiB). Only the sheet named after the language is read, with the ' +
      'hardened XLSX reader (zip limits, no macro, no formula, an isolated worker). A row with no ' +
      'translation is skipped; a row whose English changed since the file was made (column ' +
      'Fingerprint) or whose translation changed since then (column Version, when the file has it), ' +
      'an unknown or repeated key, or a text that a check refuses is refused and listed; every other row is saved as a save in the list is (Reviewed, Needs approval for a ' +
      'claim word, or Draft with asDraft). With ' +
      'aiDrafts the file is one of the draft tools and every row becomes an AI draft: it goes live ' +
      'only when a person approves it, and takes the place of no text that a person wrote or ' +
      'approved. With dryRun nothing is written. The ' +
      'answer holds counts and the first 200 refused rows (key and reason, never a text).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ImportTranslationsRequest })
  @ApiOkResponse({ type: TranslationImportReportBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  @ApiPayloadTooLargeResponse({
    ...ERROR,
    description: 'file.too-large or file.unpacked-too-large (details.maxBytes)',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'file.unsupported-type' })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description:
      'file.* (unreadable, formula-cell, too-many-rows, sheet-not-found…) or ' +
      'translations.columns-invalid (details.columns)',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'file.busy (Retry-After; another XLSX is being read)',
  })
  async importTranslationFile(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const sent = jsonOf(body);
    const invalid = closedBody(request, sent, [
      'language',
      'data',
      'asDraft',
      'aiDrafts',
      'dryRun',
    ]);
    if (invalid !== null) throw invalid;
    const result = await this.importFile.execute(context, sent as Record<string, unknown>);
    logRoute(
      this.#logger,
      'languages.import-translations-route',
      context,
      result.ok ? (result.value.dryRun ? 'checked' : 'imported') : result.error.code,
    );
    if (!result.ok) {
      if (result.error.code === 'file.busy') {
        response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
      }
      throw refusal(result.error, context, this.#logger);
    }
    return JSON.parse(JSON.stringify(result.value)) as TranslationImportReportBody;
  }
}
