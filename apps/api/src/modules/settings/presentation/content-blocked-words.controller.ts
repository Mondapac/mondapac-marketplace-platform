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
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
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
import { EXPORT_FORMATS, writeChunks } from '../../../platform/list-export';
import { AddContentBlockedWords } from '../application/use-cases/add-content-blocked-words.use-case';
import { ChangeBlockedWordCategory } from '../application/use-cases/change-blocked-word-category.use-case';
import { CountContentBlockedWords } from '../application/use-cases/count-content-blocked-words.use-case';
import { ExportContentBlockedWords } from '../application/use-cases/export-content-blocked-words.use-case';
import { ImportContentBlockedWords } from '../application/use-cases/import-content-blocked-words.use-case';
import { ListContentBlockedWords } from '../application/use-cases/list-content-blocked-words.use-case';
import { MakeBlockedWordCategory } from '../application/use-cases/make-blocked-word-category.use-case';
import { MoveContentBlockedWords } from '../application/use-cases/move-content-blocked-words.use-case';
import { RemoveContentBlockedWords } from '../application/use-cases/remove-content-blocked-words.use-case';
import { ScanBlockedContent } from '../application/use-cases/scan-blocked-content.use-case';
import { TestBlockedText } from '../application/use-cases/test-blocked-text.use-case';
import { ViewBlockedWordCategories } from '../application/use-cases/view-blocked-word-categories.use-case';
import {
  BLOCKED_WORD_EXPORT_COLUMNS,
  BLOCKED_WORD_SORTS,
  BLOCKED_WORD_VIEWS,
} from '../domain/blocked-word-list';
import { SETTINGS_CONTENT_STEP_UP } from '../contracts/step-up';
import {
  AddContentBlockedWordsRequest,
  AddedContentBlockedWordsBody,
  BlockedWordCategoriesBody,
  BlockedWordCategoryBody,
  BlockedWordIdsRequest,
  BlockedWordsMovedBody,
  BlockedWordsRemovedBody,
  ChangeBlockedWordCategoryRequest,
  ContentBlockedWordCountsBody,
  ContentBlockedWordPageBody,
  ImportContentBlockedWordsReportBody,
  ImportContentBlockedWordsRequest,
  MakeBlockedWordCategoryRequest,
  ScanBlockedContentBody,
  ScanBlockedContentRequest,
  TestBlockedTextBody,
  TestBlockedTextRequest,
} from './content-blocked-words.dto';
import { closedBody, fail, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const STEP_UP_FORBIDDEN =
  'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
  'second-factor.enrolment-required';
const WRITE =
  'Needs the protected settings.content.manage and a fresh two-step proof of this admin ' +
  '(`POST identity/admin/step-up/verify` for settings.content.change); refused in an acting-as ' +
  'session. Live at once; audited by row id (never a word).';

/** `page` and `pageSize` arrive as text in a query string; the list contract wants whole numbers. */
function numbersOf(query: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (typeof value === 'string' && /^[0-9]{1,6}$/.test(value)) out[key] = Number(value);
  }
  return out;
}

const jsonOf = (body: unknown): unknown =>
  typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {};

/**
 * The Market's blocked words page (unified blocked words phase 3): a super list per language, its
 * export and import, adding, removing and moving words, the categories with their actions per
 * area, and a text test. Admin only; every answer is `Cache-Control: no-store`.
 */
@ApiTags('settings')
@RoutePopulation('admin')
@ReadsSession()
@Controller('settings/admin/content/blocked-words')
export class AdminBlockedWordsController {
  readonly #logger = new Logger('AdminBlockedWordsController');

  constructor(
    private readonly list: ListContentBlockedWords,
    private readonly counts: CountContentBlockedWords,
    private readonly exportFile: ExportContentBlockedWords,
    private readonly categories: ViewBlockedWordCategories,
    private readonly testText: TestBlockedText,
    private readonly scanContent: ScanBlockedContent,
    private readonly addWords: AddContentBlockedWords,
    private readonly importWords: ImportContentBlockedWords,
    private readonly removeWords: RemoveContentBlockedWords,
    private readonly moveWords: MoveContentBlockedWords,
    private readonly makeCategory: MakeBlockedWordCategory,
    private readonly changeCategory: ChangeBlockedWordCategory,
  ) {}

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  @Get()
  @ApiOperation({
    summary: 'The blocked words of one language as a super list (admin)',
    description:
      'Needs settings.content.view. `language` is required (an ISO 639 code). Views (`view`: live, ' +
      'the default, removed, all) with counts; filters `category` (id) and `source` (base or ' +
      'admin); `q` searches the word and its note; sort word (default), added or category; page ' +
      'numbers or Previous and Next. Also `languages` (every language with a word) and `live` ' +
      'with the 500-word `limit` for the status line.',
  })
  @ApiQuery({ name: 'language', required: true, example: 'fa' })
  @ApiQuery({ name: 'view', required: false, enum: BLOCKED_WORD_VIEWS })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'source', required: false, enum: ['base', 'admin'] })
  @ApiQuery({ name: 'sort', required: false, enum: BLOCKED_WORD_SORTS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiOkResponse({ type: ContentBlockedWordPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async rows(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ContentBlockedWordPageBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, numbersOf({ ...query }));
    this.log(
      'settings.list-content-blocked-words-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const page = result.value;
    return {
      language: page.language,
      items: page.items.map((row) => ({ ...row })),
      total: page.total,
      page: page.page,
      pageSize: page.pageSize,
      paging: page.paging,
      hasNext: page.hasNext,
      counts: { ...page.counts },
      live: page.live,
      limit: page.limit,
      languages: page.languages.map((language) => ({ ...language })),
    };
  }

  @Get('counts')
  @ApiOperation({
    summary: 'The counts of the list views for the filters on show (admin)',
    description: 'Needs settings.content.view. Query: `language`, `q`, `category`, `source`.',
  })
  @ApiQuery({ name: 'language', required: true, example: 'fa' })
  @ApiOkResponse({ type: ContentBlockedWordCountsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async viewCounts(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ContentBlockedWordCountsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.counts.execute(context, { ...query });
    this.log(
      'settings.count-content-blocked-words-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { counts: { ...result.value.counts } };
  }

  @Get('categories')
  @ApiOperation({
    summary: 'The categories of the blocked words, with their actions (admin)',
    description:
      'Needs settings.content.view. Every category, archived ones included, with its names per ' +
      'language, what its words do in catalogue, reviews and assistant (refuse, hold or off), its ' +
      'version and its live word count.',
  })
  @ApiOkResponse({ type: BlockedWordCategoriesBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async viewCategories(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<BlockedWordCategoriesBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.categories.execute(context, {});
    this.log(
      'settings.view-blocked-word-categories-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { categories: result.value.map((category) => ({ ...category })) };
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export the blocked words of the list as a file (admin)',
    description:
      'Needs settings.content.view. `language` is a code, or `all` for every language in one ' +
      'sheet. `format` is csv (default) or xlsx. A language file has the columns Word, Category ' +
      "and the optional columns in the order given; its sheet is named by the language's English " +
      'name, so the file imports back. Rows are `ids` (at most 200) or the selector keys of the ' +
      'list. CSV: a text cell that starts with = + - @ gets a leading quote.',
  })
  @ApiQuery({ name: 'language', required: true, example: 'fa' })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({
    name: 'columns',
    required: false,
    description: BLOCKED_WORD_EXPORT_COLUMNS.join(', '),
  })
  @ApiQuery({ name: 'ids', required: false })
  @ApiOkResponse({ description: 'blocked-words-<language>-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max)' })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportFile.execute(context, numbersOf({ ...query }));
    this.log(
      'settings.export-content-blocked-words-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) {
      const error =
        result.error.code === 'batch.too-large'
          ? fail(413, 'batch.too-large', { max: result.error.max })
          : refusal(result.error, context, this.#logger);
      response
        .status(error.getStatus())
        .setHeader('Cache-Control', 'no-store')
        .json(error.getResponse());
      return;
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      this.#logger.warn({
        msg: 'settings.export-content-blocked-words',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Post('scan')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Scan existing content for words of the live list (admin)',
    description:
      'Needs settings.content.view. Reads only: nothing is changed, saved or logged. Without a ' +
      '`source` it answers the sources; with one it reads one page of 200 records and answers ' +
      'the hits (record, field, categories; never a text or a word) and `next`, the cursor of ' +
      'the next page (null at the end).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ScanBlockedContentRequest })
  @ApiOkResponse({ type: ScanBlockedContentBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  async scan(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<ScanBlockedContentBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['source', 'after']);
    if (invalid !== null) throw invalid;
    const result = await this.scanContent.execute(context, jsonOf(body) as Record<string, unknown>);
    this.log(
      'settings.scan-blocked-content-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return {
      sources: result.value.sources.map((source) => ({ ...source })),
      page:
        result.value.page === null
          ? null
          : {
              ...result.value.page,
              hits: result.value.page.hits.map((hit) => ({
                ...hit,
                categories: hit.categories.map((category) => ({ ...category })),
              })),
            },
    };
  }

  @Post('test')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Test a text against the live words (admin)',
    description:
      'Needs settings.content.view. Reads only: nothing is saved or logged. Answers the live ' +
      'words the text holds and, per area, clear, hold or refuse (the strictest action).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: TestBlockedTextRequest })
  @ApiOkResponse({ type: TestBlockedTextBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  async test(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<TestBlockedTextBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['text']);
    if (invalid !== null) throw invalid;
    const result = await this.testText.execute(context, jsonOf(body) as Record<string, unknown>);
    this.log('settings.test-blocked-text-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return {
      outcome: { ...result.value.outcome },
      hits: result.value.hits.map((hit) => ({ ...hit })),
    };
  }

  @Post()
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_CONTENT_STEP_UP)
  @ApiOperation({
    summary: 'Add blocked words to one language and category (admin)',
    description:
      WRITE +
      ' `language` is an ISO 639 code; `words` 1 to 50 words or short phrases (2 to 64 characters, ' +
      'folded to lower case); `categoryId` an active category; `note` optional (500 characters). A ' +
      'word listed already is not added again. At most 500 live words a language (400 too-many).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: AddContentBlockedWordsRequest })
  @ApiOkResponse({ type: AddedContentBlockedWordsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  async add(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AddedContentBlockedWordsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['language', 'categoryId', 'note', 'words']);
    if (invalid !== null) throw invalid;
    const result = await this.addWords.execute(context, jsonOf(body) as Record<string, unknown>);
    this.log(
      'settings.add-content-blocked-words-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return {
      added: result.value.added.map((row) => ({ ...row })),
      alreadyListed: result.value.alreadyListed,
    };
  }

  private async importWith(
    dryRun: boolean,
    context: CallContext,
    request: Request,
    response: Response,
    body: unknown,
  ): Promise<ImportContentBlockedWordsReportBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, jsonOf(body), ['language', 'data', 'categoryId']);
    if (invalid !== null) throw invalid;
    const result = await this.importWords.execute(context, {
      ...(jsonOf(body) as Record<string, unknown>),
      dryRun,
    });
    this.log(
      'settings.import-content-blocked-words-route',
      context,
      result.ok ? (dryRun ? 'checked' : 'imported') : result.error.code,
    );
    if (!result.ok) {
      if (result.error.code === 'file.busy') {
        response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
      }
      throw refusal(result.error, context, this.#logger);
    }
    return JSON.parse(JSON.stringify(result.value)) as ImportContentBlockedWordsReportBody;
  }

  @Post('import/check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check an XLSX of words without saving (admin)',
    description:
      'Needs settings.content.manage (no code is spent: nothing is written). Reads only the sheet ' +
      "named by the language's English name (Word, then optional Category and Note) with the " +
      'hardened XLSX reader and answers what an import would add, skip and refuse (row numbers and ' +
      'reasons, never a word).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ImportContentBlockedWordsRequest })
  @ApiOkResponse({ type: ImportContentBlockedWordsReportBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  checkImport(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    return this.importWith(true, context, request, response, body);
  }

  @Post('import')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_CONTENT_STEP_UP)
  @ApiOperation({
    summary: 'Import an XLSX of words into one language (admin)',
    description: WRITE + ' The same file and rules as the check; all rows that pass are added.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ImportContentBlockedWordsRequest })
  @ApiOkResponse({ type: ImportContentBlockedWordsReportBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  runImport(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    return this.importWith(false, context, request, response, body);
  }

  @Post('remove')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_CONTENT_STEP_UP)
  @ApiOperation({
    summary: 'Remove blocked words (admin)',
    description:
      WRITE + ' `ids` 1 to 200 word ids; a word gone already is skipped and spends no proof.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: BlockedWordIdsRequest })
  @ApiOkResponse({ type: BlockedWordsRemovedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  async remove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BlockedWordsRemovedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['ids']);
    if (invalid !== null) throw invalid;
    const result = await this.removeWords.execute(context, jsonOf(body) as Record<string, unknown>);
    this.log(
      'settings.remove-content-blocked-words-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { removed: result.value.removed };
  }

  @Post('move')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_CONTENT_STEP_UP)
  @ApiOperation({
    summary: 'Move blocked words to another category (admin)',
    description: WRITE + ' `ids` 1 to 200 word ids; `categoryId` an active category.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: BlockedWordIdsRequest })
  @ApiOkResponse({ type: BlockedWordsMovedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  async move(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BlockedWordsMovedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['ids', 'categoryId']);
    if (invalid !== null) throw invalid;
    const result = await this.moveWords.execute(context, jsonOf(body) as Record<string, unknown>);
    this.log(
      'settings.move-content-blocked-words-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { moved: result.value.moved };
  }

  @Post('categories')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_CONTENT_STEP_UP)
  @ApiOperation({
    summary: 'Make a category (admin)',
    description:
      WRITE +
      ' `names` is a name per language (1 to 64 characters, at least one, no two active ' +
      'categories share a name); `actions` is refuse, hold or off for catalogue, reviews and assistant.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: MakeBlockedWordCategoryRequest })
  @ApiOkResponse({ type: BlockedWordCategoryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  async make(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BlockedWordCategoryBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['names', 'actions']);
    if (invalid !== null) throw invalid;
    const result = await this.makeCategory.execute(
      context,
      jsonOf(body) as Record<string, unknown>,
    );
    this.log(
      'settings.make-blocked-word-category-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { ...result.value };
  }

  @Post('categories/:id')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_CONTENT_STEP_UP)
  @ApiOperation({
    summary: 'Change, archive or restore a category (admin)',
    description:
      WRITE +
      ' Sends the whole category with `expectedVersion` (409 settings.conflict when it moved on). ' +
      'Archiving is refused while the category has live words (409 blocked-words.category-not-empty); ' +
      'the last active category cannot be archived.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: ChangeBlockedWordCategoryRequest })
  @ApiOkResponse({ type: BlockedWordCategoryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  async change(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<BlockedWordCategoryBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'names', 'actions', 'archived']);
    if (invalid !== null) throw invalid;
    const result = await this.changeCategory.execute(context, {
      ...(jsonOf(body) as Record<string, unknown>),
      id,
    });
    this.log(
      'settings.change-blocked-word-category-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { ...result.value };
  }
}
