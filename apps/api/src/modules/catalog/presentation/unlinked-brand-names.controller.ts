import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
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
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { EXPORT_FORMATS } from '../application/use-cases/brand-export.use-case';
import { UnlinkedBrandNameLink } from '../application/use-cases/unlinked-brand-name-link.use-case';
import {
  UNLINKED_EXPORT_COLUMNS,
  UNLINKED_EXPORT_MAX_ROWS,
  UnlinkedBrandNamesExport,
} from '../application/use-cases/unlinked-brand-names-export.use-case';
import { UnlinkedBrandNamesIgnore } from '../application/use-cases/unlinked-brand-names-ignore.use-case';
import { UnlinkedBrandNamesList } from '../application/use-cases/unlinked-brand-names-list.use-case';
import { BRAND_ADMIN_STATUS } from './brand-admin.controller';
import { closedBody, numericQuery, pageQuery, refusalWith, type Refusal } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';
import {
  UnlinkedBrandNameLinkBody,
  UnlinkedBrandNameLinkRequest,
  UnlinkedBrandNamesBody,
  UnlinkedBrandNamesIgnoredBody,
  UnlinkedBrandNamesIgnoreRequest,
} from './unlinked-brand-names.dto';
import { writeChunks } from './write-chunks';

/** The brand routes' statuses, and the two refusals of this page: both 404 or 409. */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  ...BRAND_ADMIN_STATUS,
  'brand.not-active': 409,
  'brand-name.not-found': 404,
});

const refusal = (error: Refusal, response: Response, context?: CallContext): HttpException =>
  refusalWith(STATUS, error, response, context, 'catalog.unlinked-brand-names-unmapped-refusal');

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const SORTS = ['products', 'sellers', 'name', 'spellings'];
const FILTER_TEXT =
  '`view` is open (the default) or ignored; `onlyFromSeveralSellers=true` keeps names two or ' +
  'more sellers typed; `q` matches a spelling (any case) or its name key.';

/**
 * The Unlinked names page over HTTP (brands v2 phase 3, design section 5.1): the brand texts of
 * the request's Market's published products that named no brand, grouped by name key; link a
 * name to a brand, set names aside or bring them back, and export the list. Same session, CSRF
 * and error format as the brand routes; thin adapters over one use case each.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@Controller('catalog/admin/unlinked-brand-names')
export class UnlinkedBrandNamesController {
  readonly #logger = new Logger('UnlinkedBrandNamesController');

  constructor(
    private readonly listNames: UnlinkedBrandNamesList,
    private readonly exportNames: UnlinkedBrandNamesExport,
    private readonly linkName: UnlinkedBrandNameLink,
    private readonly ignoreNames: UnlinkedBrandNamesIgnore,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the unlinked brand names',
    description:
      "Needs catalog.brand.read. The brand texts of the request's Market's published products " +
      'that named no brand, one row per name key, with up to 5 spellings, product and seller ' +
      'counts and the closest active brand. ' +
      FILTER_TEXT +
      ' Sorted by `sort` (products, the default, sellers, name, spellings) and `direction`; read ' +
      'by page number (`page`, `pageSize` 1 to 100, with a total) or Previous and Next ' +
      '(`paging=prev-next`). `openCount` is the size of the Open view; `capped` says the Market ' +
      'has more texts than one read folds (20,000 rows).',
  })
  @ApiQuery({ name: 'view', required: false, enum: ['open', 'ignored'] })
  @ApiQuery({ name: 'onlyFromSeveralSellers', required: false, type: Boolean })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'sort', required: false, enum: SORTS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: UnlinkedBrandNamesBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<UnlinkedBrandNamesBody> {
    const result = await this.listNames.execute(context, numericQuery(pageQuery(query)));
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as UnlinkedBrandNamesBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.unlinked-brand-names-list', context, outcome);
  }

  @Get('export')
  @ReadsSession()
  @ApiOperation({
    summary: 'Export the unlinked brand names as a file',
    description:
      'Needs catalog.brand.read. `format` is csv (the default) or xlsx: Name as typed, Other ' +
      'spellings, Products, Sellers, Closest brand, then the optional `columns` ' +
      `(${UNLINKED_EXPORT_COLUMNS.join(', ')}). The rows are \`ids\` (comma-separated name keys, ` +
      'at most 200) or every row the filter matches (' +
      FILTER_TEXT +
      ` \`sort\`, \`direction\`), at most ${UNLINKED_EXPORT_MAX_ROWS}; more is batch.too-large. ` +
      'A cell a spreadsheet would run as a formula is neutralised.',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false, description: 'Comma-separated name keys.' })
  @ApiQuery({ name: 'view', required: false, enum: ['open', 'ignored'] })
  @ApiQuery({ name: 'onlyFromSeveralSellers', required: false, type: Boolean })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'sort', required: false, enum: SORTS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiOkResponse({
    description:
      'text/csv; charset=utf-8 (unlinked-brand-names-<date>.csv) or ' +
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet (.xlsx), as an attachment',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async download(
    @Call() context: CallContext,
    @Res() response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<void> {
    const result = await this.exportNames.execute(context, { ...query });
    if (!result.ok) {
      const error = refusal(result.error, response, context);
      this.#log('catalog.unlinked-brand-names-export', context, error);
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
      const finished = await writeChunks(response, chunks);
      this.#log('catalog.unlinked-brand-names-export', context, finished ? 'ok' : 'client-gone');
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#log('catalog.unlinked-brand-names-export', context, 'stream-failed');
      response.destroy();
    }
  }

  @Post('link')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Link an unlinked name to a brand',
    description:
      'Needs catalog.brand.edit. Every spelling of the name key that the active brand does not ' +
      "answer to yet becomes its alias, and the request's Market's products with the key and no " +
      'brand are linked to it. A spelling another brand holds is brand.alias-taken (details.alias, ' +
      'details.brands); past 20 aliases is brand.alias-limit; a brand that is not active is ' +
      'brand.not-active; a key with no unlinked product is brand-name.not-found.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: UnlinkedBrandNameLinkRequest })
  @ApiOkResponse({ type: UnlinkedBrandNameLinkBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found, brand-name.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'brand.not-active, brand.alias-limit (details.max), brand.alias-taken, conflict.stale or ' +
      'conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async link(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<UnlinkedBrandNameLinkBody> {
    const input = closedBody(request, body, ['nameKey', 'brandId']);
    let outcome: UnlinkedBrandNameLinkBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.linkName.execute(context, input);
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as UnlinkedBrandNameLinkBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.unlinked-brand-name-link', context, outcome);
  }

  @Post('ignore')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Ignore unlinked names, or stop ignoring them',
    description:
      'Needs catalog.brand.edit. `ignored: true` sets names of the Open view aside; `false` ' +
      'brings set-aside names back. The rows are `nameKeys` (1 to 200) or `selector` (`q`, ' +
      '`onlyFromSeveralSellers`), every row of the view the change leaves that the filter ' +
      'matches, at most 200 (more is batch.too-large with details.total).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: UnlinkedBrandNamesIgnoreRequest })
  @ApiOkResponse({ type: UnlinkedBrandNamesIgnoredBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async ignore(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<UnlinkedBrandNamesIgnoredBody> {
    const input = closedBody(request, body, ['ignored'], ['nameKeys', 'selector']);
    let outcome: UnlinkedBrandNamesIgnoredBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.ignoreNames.execute(context, input);
      outcome = result.ok ? { ...result.value } : refusal(result.error, response, context);
    }
    return this.settle('catalog.unlinked-brand-names-ignore', context, outcome);
  }

  #log(msg: string, context: CallContext, outcome: string | HttpException): void {
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed || outcome === 'stream-failed' ? 'warn' : 'log']({
      msg,
      outcome:
        outcome instanceof HttpException
          ? (outcome.getResponse() as { code: string }).code
          : outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  private settle<T extends object>(
    msg: string,
    context: CallContext,
    outcome: T | HttpException,
  ): T {
    this.#log(msg, context, outcome instanceof HttpException ? outcome : 'ok');
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
