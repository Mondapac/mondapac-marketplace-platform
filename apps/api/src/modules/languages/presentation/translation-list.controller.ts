import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { EXPORT_FORMATS, writeChunks } from '../../../platform/list-export';
import { CountTranslationGroups } from '../application/use-cases/count-translation-groups.use-case';
import { ExportTranslationGroups } from '../application/use-cases/export-translation-groups.use-case';
import { ListTranslatableLanguages } from '../application/use-cases/list-translatable-languages.use-case';
import { ListTranslationGroups } from '../application/use-cases/list-translation-groups.use-case';
import { KEY_KINDS, TRANSLATION_LIST_STATUSES } from '../domain/translation';
import {
  TRANSLATION_EXPORT_COLUMNS,
  TRANSLATION_SORTS,
  TRANSLATION_VIEWS,
} from '../domain/translation-list';
import { fail, refusal } from './http-answers';
import { marksBody } from './translations.dto';
import {
  TranslatableLanguagesBody,
  TranslationGroupCountsBody,
  TranslationGroupPageBody,
} from './translation-list.dto';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };

/**
 * The Translations super list of the admin panel (language module build phase 7): rows of keys that
 * share an English text and a translation, with views, filters, sort, page numbers, the counts of
 * the views and the export. One language per request (`language`); saving and approving use the
 * routes of the translation store. Admin only.
 */
@ApiTags('languages')
@RoutePopulation('admin')
@ReadsSession()
@Controller('languages/admin/translation-list')
export class AdminTranslationListController {
  readonly #logger = new Logger('AdminTranslationListController');

  constructor(
    private readonly list: ListTranslationGroups,
    private readonly languagesOf: ListTranslatableLanguages,
    private readonly counts: CountTranslationGroups,
    private readonly exportFile: ExportTranslationGroups,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The translations of one language as a super list (admin)',
    description:
      'Needs languages.translation.edit. `language` is required (an added language, not the default). Keys with the same English text and the same ' +
      'translation are one row (`uses` counts them; `keys` holds each key with its version). ' +
      'Views (`view`: to-translate, the default, needs-approval, english-changed, all, ' +
      'my-edits, human-review: texts a specialist translator still has to look at) with counts; filters `area`, `kind`, `status`, `claim=yes`, `placeholders=yes`, ' +
      '`doubt=yes` (AI drafts with a doubt), `unedited=yes` (AI words that a person approved and nobody ' +
      'edited since); `q` ' +
      'searches keys, English and translation; sort area (default), uses, updated or english; ' +
      'page numbers (`paging=pages`) or Previous and Next.',
  })
  @ApiQuery({ name: 'language', required: true, example: 'fa' })
  @ApiQuery({ name: 'view', required: false, enum: TRANSLATION_VIEWS })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'area', required: false })
  @ApiQuery({
    name: 'kind',
    required: false,
    enum: KEY_KINDS,
    description: 'Where the text is shown: the buyer site, an email or a storefront page.',
  })
  @ApiQuery({ name: 'status', required: false, enum: TRANSLATION_LIST_STATUSES })
  @ApiQuery({ name: 'claim', required: false, enum: ['yes'] })
  @ApiQuery({ name: 'placeholders', required: false, enum: ['yes'] })
  @ApiQuery({ name: 'doubt', required: false, enum: ['yes'] })
  @ApiQuery({ name: 'unedited', required: false, enum: ['yes'] })
  @ApiQuery({ name: 'sort', required: false, enum: TRANSLATION_SORTS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiOkResponse({ type: TranslationGroupPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async rows(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TranslationGroupPageBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, numbersOf({ ...query }));
    this.log('languages.list-translation-groups-route', context, result.ok, result);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const page = result.value;
    return {
      language: page.language,
      items: page.items.map((row) => ({
        id: row.id,
        keys: row.keys.map((key) => ({ key: key.key, version: key.version })),
        kind: row.kind,
        areas: [...row.areas],
        english: row.english,
        status: row.status,
        text: row.text,
        sensitive: row.sensitive,
        uses: row.uses,
        updatedAt: row.updatedAtMs === null ? null : new Date(row.updatedAtMs).toISOString(),
        mine: row.mine,
        approvableByYou: row.approvableByYou,
        aiDraft: marksBody(row.aiDraft),
        newClaim: row.newClaim,
        needsHumanReview: row.needsHumanReview,
      })),
      total: page.total,
      page: page.page,
      pageSize: page.pageSize,
      paging: page.paging,
      hasNext: page.hasNext,
      counts: { ...page.counts },
      areas: [...page.areas],
    };
  }

  // Before the list's own path parameters, so `languages` is never read as a language code.
  @Get('languages')
  @ApiOperation({
    summary: 'The languages a translator can work on (admin)',
    description:
      'Needs languages.translation.edit (not the language keys: an outside translator has only ' +
      'the two translation keys). Every language added to the Market except its default, with ' +
      'its names, direction, state and the whole percent Reviewed.',
  })
  @ApiOkResponse({ type: TranslatableLanguagesBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async translatableLanguages(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TranslatableLanguagesBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.languagesOf.execute(context, {});
    this.log('languages.list-translatable-languages-route', context, result.ok, result);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { languages: result.value.map((row) => ({ ...row })) };
  }

  @Get('counts')
  @ApiOperation({
    summary: 'The counts of the list views for the filters on show (admin)',
    description:
      'Needs languages.translation.edit. Query: `q`, `area`, `kind`, `status`, `claim`, `placeholders`, `doubt`, `unedited` ' +
      '(the view, sort and page do not change the counts).',
  })
  @ApiQuery({ name: 'language', required: true, example: 'fa' })
  @ApiOkResponse({ type: TranslationGroupCountsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async viewCounts(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TranslationGroupCountsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.counts.execute(context, { ...query });
    this.log('languages.count-translation-groups-route', context, result.ok, result);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { counts: { ...result.value.counts } };
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export the translations of the list as a file (admin)',
    description:
      'Needs languages.translation.edit. `format` is csv (default) or xlsx. `columns` is the ' +
      `optional columns in the order shown (${TRANSLATION_EXPORT_COLUMNS.join(', ')}); area, ` +
      'English, translation, uses, status and Needs human review are always there. The rows are `ids` (the ids of ' +
      'rows, comma-separated, at most 200) or the selector keys of the list, at most 10,000 ' +
      '(more: batch.too-large). CSV: a text cell that starts with = + - @ gets a leading quote.',
  })
  @ApiQuery({ name: 'language', required: true, example: 'fa' })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiOkResponse({
    description: 'translations-<language>-<date>.csv or .xlsx, as an attachment',
  })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'translations.key-not-found' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportFile.execute(context, numbersOf({ ...query }));
    this.log('languages.export-translation-groups-route', context, result.ok, result);
    if (!result.ok) {
      const error =
        result.error.code === 'batch.too-large'
          ? fail(413, 'batch.too-large', {
              max: result.error.max,
              ...(result.error.total === undefined ? {} : { total: result.error.total }),
            })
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
        msg: 'languages.export-translation-groups',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  private log(
    msg: string,
    context: CallContext,
    ok: boolean,
    result: { readonly ok: boolean; readonly error?: { readonly code: string } },
  ): void {
    this.#logger.log({
      msg,
      outcome: ok ? 'read' : (result.error?.code ?? 'refused'),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

/** `page` and `pageSize` arrive as text in a query string; the list contract wants whole numbers. */
function numbersOf(query: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (typeof value === 'string' && /^[0-9]{1,6}$/.test(value)) out[key] = Number(value);
  }
  return out;
}
