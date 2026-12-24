import {
  applyDecorators,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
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
import { BrandAliasesSet } from '../application/use-cases/brand-aliases-set.use-case';
import { BrandApprove } from '../application/use-cases/brand-approve.use-case';
import { BrandArchiveImpact } from '../application/use-cases/brand-archive-impact.use-case';
import { BrandArchive } from '../application/use-cases/brand-archive.use-case';
import { BrandBulk } from '../application/use-cases/brand-bulk.use-case';
import { BrandCreate } from '../application/use-cases/brand-create.use-case';
import { BrandEdit } from '../application/use-cases/brand-edit.use-case';
import {
  BRAND_EXPORT_COLUMNS,
  BRAND_EXPORT_MAX_IDS,
  BRAND_EXPORT_MAX_PROPOSALS,
  BRAND_EXPORT_MAX_ROWS,
  BrandExport,
  EXPORT_FORMATS,
} from '../application/use-cases/brand-export.use-case';
import { BrandGet } from '../application/use-cases/brand-get.use-case';
import { BrandHistory } from '../application/use-cases/brand-history.use-case';
import { BrandImageView } from '../application/use-cases/brand-image-view.use-case';
import {
  BrandImageUpload,
  type BrandImageUploadInput,
} from '../application/use-cases/brand-image-upload.use-case';
import { BrandLanguages } from '../application/use-cases/brand-languages.use-case';
import { BrandList } from '../application/use-cases/brand-list.use-case';
import { BrandMerge } from '../application/use-cases/brand-merge.use-case';
import { BrandMergeImpact } from '../application/use-cases/brand-merge-impact.use-case';
import { BrandMergeUndo } from '../application/use-cases/brand-merge-undo.use-case';
import { BrandMerges } from '../application/use-cases/brand-merges.use-case';
import { BrandPageSave } from '../application/use-cases/brand-page-save.use-case';
import { BrandRestore } from '../application/use-cases/brand-restore.use-case';
import { BrandSimilar } from '../application/use-cases/brand-similar.use-case';
import { BrandMergeQueueDismiss } from '../application/use-cases/brand-merge-queue-dismiss.use-case';
import { BrandMergeQueueList } from '../application/use-cases/brand-merge-queue-list.use-case';
import {
  BrandAliasesBody,
  BrandAliasesRequest,
  BrandArchiveBody,
  BrandArchiveImpactBody,
  BrandArchiveRequest,
  BrandBulkRequest,
  BrandCreateRequest,
  BrandDetailBody,
  BrandEditRequest,
  BrandImageUploadBody,
  BrandImageUploadRequest,
  BrandLanguagesBody,
  BrandListBody,
  BrandBulkBody,
  BrandMergeBody,
  BrandMergeImpactBody,
  BrandMergesBody,
  BrandMergeUndoBody,
  BrandMergeRequest,
  BrandPageSaveBody,
  BrandPageSaveRequest,
  BrandRestoreBody,
  BrandSimilarBody,
  BrandVersionRequest,
  BrandWrapBody,
  MergeQueueBody,
  MergeQueueDismissedBody,
  MergeQueueDismissRequest,
} from './brand.dto';
import { BrandHistoryBody } from './brand-history.dto';
import {
  closedBody,
  fail,
  numericQuery,
  optionalClosedBody,
  pageQuery,
  refusalWith,
  type Refusal,
} from './http-answers';
import { ApiErrorBody } from './platform-product.dto';
import { writeChunks } from './write-chunks';

/**
 * The HTTP status of each refusal of the admin brand routes (catalog brand package). A malformed
 * request is 400; an unknown or malformed brand id is 404; a state that refuses the change (a taken
 * slug or look-alike name, a brand that is not a draft or is archived, a stale version, a merge
 * target that is not active) is 409; a merge of a brand into itself is 422; a missing dependency is
 * 503.
 */
export const BRAND_ADMIN_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'brand.slug-invalid': 400,
  'brand.not-found': 404,
  'brand-image.not-found': 404,
  'brand-merge-queue.group-not-found': 404,
  'brand.slug-taken': 409,
  'brand.near-duplicate': 409,
  'brand.alias-taken': 409,
  'brand.alias-limit': 409,
  'file.too-large': 413,
  'file.unsupported-type': 415,
  'file.too-many-pixels': 422,
  'file.too-small': 422,
  'file.unreadable': 422,
  'file.bad-shape': 422,
  'brand.slug-locked': 409,
  'brand.not-draft': 409,
  'brand.archived': 409,
  'brand.already-archived': 409,
  'brand.archive-reason-invalid': 400,
  'brand.products-choice-required': 409,
  'brand.not-archived': 409,
  'brand.restore-merged': 409,
  'brand.proposal-limit': 409,
  'brand.merge-target-not-active': 409,
  'brand.merge-source-archived': 409,
  'brand.merge-not-current': 409,
  'brand-merge.not-found': 404,
  'brand-merge.already-undone': 409,
  'brand-merge.undo-expired': 409,
  'brand-merge.later-merge-first': 409,
  'conflict.stale': 409,
  'conflict.retry': 409,
  'brand.merge-into-itself': 422,
  'batch.too-large': 413,
  'brand.languages-unavailable': 503,
  'access.unavailable': 503,
});

const refusal = (error: Refusal, response: Response, context?: CallContext): HttpException =>
  refusalWith(BRAND_ADMIN_STATUS, error, response, context, 'catalog.brand-admin-unmapped-refusal');

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const BRAND_PARAM = { name: 'brandId', description: 'The brand. A UUID v7.' };
/** The filter query parameters the list and the export share. */
const FILTER_QUERIES = [
  { name: 'status', required: false, enum: ['draft', 'active', 'archived'] },
  {
    name: 'originCountry',
    required: false,
    description: 'ISO 3166-1 alpha-2 code, two uppercase letters; exact match.',
  },
  {
    name: 'createdFrom',
    required: false,
    description: 'ISO 8601 instant with an offset or Z; brands created at or after it (inclusive).',
    example: '2026-11-01T00:00:00+10:00',
  },
  {
    name: 'createdTo',
    required: false,
    description:
      'ISO 8601 instant with an offset or Z; brands created before it (exclusive). Must be ' +
      'after createdFrom.',
    example: '2026-12-01T00:00:00+10:00',
  },
  {
    name: 'missingLocale',
    required: false,
    description:
      'A language code: only brands with no short description in that language (a translation ' +
      'that needs an update is not missing).',
    example: 'fa',
  },
] as const;
const SWITCH_QUERIES = [
  { name: 'onlyWithoutLogo', description: 'true: only brands without a logo image.' },
  {
    name: 'onlyWithoutProducts',
    description: "true: only brands with no published product in the request's Market.",
  },
  { name: 'onlyProposedBySellers', description: 'true: only brands a seller proposed.' },
] as const;
const FILTER_TEXT =
  '`status` and `originCountry` (ISO 3166-1 alpha-2, uppercase, exact) filter; `createdFrom` ' +
  '(inclusive) and `createdTo` (exclusive) are ISO 8601 instants with an offset; an unknown ' +
  'status, a malformed country or instant, or a range that ends at or before it starts is 400 ' +
  'validation.failed.';
const filterQueries = (): MethodDecorator & ClassDecorator =>
  applyDecorators(
    ...FILTER_QUERIES.map((query) => ApiQuery({ ...query })),
    ...SWITCH_QUERIES.map((query) => ApiQuery({ ...query, required: false, type: Boolean })),
  );
const CONTENT_KEYS = [
  'slug',
  'summary',
  'originCountry',
  'logoImageId',
  'logoAlt',
  'headerImageId',
] as const;

/** The body of the large upload route comes as bytes; anything else is passed on to be refused. */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Brand administration over HTTP (catalog brand package): list, read, create, edit, archive and
 * approve brands, merge brands, settle the merge queue, and export the list as a file. Every route
 * reads the admin session of the request's Market (`@ReadsSession`), so a write needs the CSRF
 * token and the admin panel's origin; JSON only, closed bodies. Thin adapters: each route calls one use case through its gate,
 * which checks `catalog.brand.read` (reads) or `catalog.brand.edit` (writes), and maps the answer
 * to the error format `{ statusCode, code, details? }`. Every route logs its outcome code with the
 * correlation id; never a body or a text.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@Controller('catalog/admin/brands')
export class BrandAdminController {
  readonly #logger = new Logger('BrandAdminController');

  constructor(
    private readonly listBrands: BrandList,
    private readonly exportBrands: BrandExport,
    private readonly getBrand: BrandGet,
    private readonly createBrand: BrandCreate,
    private readonly editBrand: BrandEdit,
    private readonly archiveBrand: BrandArchive,
    private readonly approveBrand: BrandApprove,
    private readonly mergeBrands: BrandMerge,
    private readonly mergeQueue: BrandMergeQueueList,
    private readonly dismissGroup: BrandMergeQueueDismiss,
    private readonly bulkBrands: BrandBulk,
    private readonly uploadImage: BrandImageUpload,
    private readonly setAliases: BrandAliasesSet,
    private readonly viewImage: BrandImageView,
    private readonly brandHistory: BrandHistory,
    private readonly undoMerge: BrandMergeUndo,
    private readonly mergeImpact: BrandMergeImpact,
    private readonly brandMerges: BrandMerges,
    private readonly restoreBrand: BrandRestore,
    private readonly archiveImpact: BrandArchiveImpact,
    private readonly brandLanguages: BrandLanguages,
    private readonly savePage: BrandPageSave,
    private readonly similarBrands: BrandSimilar,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List brands',
    description:
      'Needs catalog.brand.read. Read by page number (`page`, `pageSize`, with a total) or ' +
      'Previous and Next (`paging=prev-next`, no total), sorted by `sort` (name, status, created, ' +
      'updated, products) and `direction`; or, as the older panel does, keyset-paged by name: send ' +
      '`nextAfterId` of the previous page as `afterId` (`afterId`/`limit` do not mix with the page ' +
      'keys). ' +
      FILTER_TEXT +
      ' `q` (older name `search`) matches the name, the slug or an alias. ' +
      '`pageSize` and `limit` are 1 to 100. Each row names the `actions` the caller may run.',
  })
  @filterQueries()
  @ApiQuery({
    name: 'ids',
    required: false,
    description:
      'Up to 100 brand ids, comma separated: only these brands (to name brands a form already ' +
      'holds). An unknown id is left out.',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'search', required: false, deprecated: true, description: 'Older name of q.' })
  @ApiQuery({
    name: 'sort',
    required: false,
    enum: ['name', 'status', 'created', 'updated', 'products'],
  })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'afterId', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: BrandListBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<BrandListBody> {
    const result = await this.listBrands.execute(context, numericQuery(pageQuery(query)));
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BrandListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.brand-list', context, outcome);
  }

  @Get('merge-queue')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the merge queue',
    description:
      'Needs catalog.brand.read. Groups of brands whose names are near-duplicates of each other ' +
      '(case, punctuation, "&" or "and"), found by the migration. Nothing is merged by itself: ' +
      'settle a group with POST /catalog/admin/brands/{brandId}/merge or merge-queue/dismiss.',
  })
  @ApiOkResponse({ type: MergeQueueBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async queue(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<MergeQueueBody> {
    const result = await this.mergeQueue.execute(context, query as Record<string, never>);
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as MergeQueueBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.brand-merge-queue-list', context, outcome);
  }

  @Post('merge-queue/dismiss')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Keep the brands of a merge-queue group apart',
    description:
      'Needs catalog.brand.edit. Resolves every open row of the group as kept-separate; the ' +
      'brands are untouched.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: MergeQueueDismissRequest })
  @ApiOkResponse({ type: MergeQueueDismissedBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand-merge-queue.group-not-found' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async dismiss(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<MergeQueueDismissedBody> {
    const input = closedBody(request, body, ['groupKey']);
    let outcome: MergeQueueDismissedBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.dismissGroup.execute(context, { groupKey: input.groupKey });
      outcome = result.ok ? { ...result.value } : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-merge-queue-dismiss', context, outcome);
  }

  @Post('bulk')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Run one action on several brands',
    description:
      'Needs catalog.brand.edit. `action` is approve, turn-down (a seller proposal only), archive ' +
      '(with an optional `reason`, and `products: "unlink"` to leave the products of the rows ' +
      'without a brand; without it a row with products is skipped, brand.products-choice-required), merge (every row into `targetBrandId`, an active brand) or ' +
      'set-origin (`originCountry`, or null to clear). The rows are `items` (`{ id, version }`, 1 ' +
      'to 50) or a `selector` (the list filter; at most 50 matches). Each row goes through the ' +
      "single action with the caller's own keys and its own audit row, so a row that changed or is " +
      'in the wrong state is skipped (`results`), never forced. The answer is 200 with counts even ' +
      'when every row was skipped.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: BrandBulkRequest })
  @ApiOkResponse({ type: BrandBulkBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large (max 50)' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async bulk(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BrandBulkBody> {
    const input = closedBody(
      request,
      body,
      ['action'],
      ['items', 'selector', 'reason', 'products', 'targetBrandId', 'originCountry'],
    );
    let outcome: BrandBulkBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.bulkBrands.execute(context, input);
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandBulkBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-bulk', context, outcome);
  }

  @Post('images')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Upload a brand logo or header picture',
    description:
      'Needs catalog.brand.edit. `{ slot, image }`, the picture as base64 (JPEG, PNG or WebP, read ' +
      'from the content). The server writes new, metadata-free files: a logo fitted in 256 and ' +
      '128 px squares as PNG, WebP and AVIF (transparency kept; at least 64 x 64 px, at most 2 MiB, ' +
      'no longer than 4 to 1); a header cropped at the centre to 1600 x 400 and 800 x 200 as JPEG, ' +
      'WebP and AVIF (at least 800 x 200 px, at most 4 MiB). The picture belongs to no brand ' +
      'until a brand is saved with its id as `logoImageId` or `headerImageId`. The body may be ' +
      'about 5.6 MB only on this route, and only with an admin session cookie and the CSRF header.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: BrandImageUploadRequest })
  @ApiCreatedResponse({ type: BrandImageUploadBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'file.too-large' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'file.unsupported-type' })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'file.too-small, file.too-many-pixels, file.unreadable or file.bad-shape',
  })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable (with Retry-After when the image workers are busy)',
  })
  async upload(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BrandImageUploadBody> {
    let outcome: BrandImageUploadBody | HttpException;
    if (request.is('application/json') !== 'application/json') {
      outcome = fail(415, 'request.body-unsupported');
    } else {
      // A body that is not an object reaches the use case, which refuses it as validation.failed.
      const result = await this.uploadImage.execute(context, jsonOf(body) as BrandImageUploadInput);
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandImageUploadBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-image-upload', context, outcome);
  }

  @Get('languages')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the languages a brand text may have',
    description:
      "Needs catalog.brand.read. Every language of the request's Market with its names, direction " +
      'and state, the default one first. When they cannot be read the answer is ' +
      'brand.languages-unavailable, never a shorter list.',
  })
  @ApiOkResponse({ type: BrandLanguagesBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'brand.languages-unavailable or access.unavailable',
  })
  async languages(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<BrandLanguagesBody> {
    const result = await this.brandLanguages.execute(context);
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BrandLanguagesBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.brand-languages', context, outcome);
  }

  @Get('archive-impact')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Count the products that archiving brands would leave without one',
    description:
      'Needs catalog.brand.read. `brandIds` is a comma-separated list of 1 to 50 brands. For the ' +
      "request's Market: the products (any status) and sellers per brand and in total. Changes " +
      'nothing.',
  })
  @ApiQuery({ name: 'brandIds', required: true, description: 'Comma-separated UUIDs.' })
  @ApiOkResponse({ type: BrandArchiveImpactBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async impactOfArchive(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query('brandIds') brandIds?: string,
  ): Promise<BrandArchiveImpactBody> {
    const result = await this.archiveImpact.execute(context, { brandIds: brandIds ?? '' });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BrandArchiveImpactBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.brand-archive-impact', context, outcome);
  }

  @Get('export')
  @ReadsSession()
  @ApiOperation({
    summary: 'Export the brands of the list as a file',
    description:
      'Needs catalog.brand.read. `format` is csv (the default) or xlsx, with the same columns and ' +
      'header row: Brand, Slug, Status, Origin country, Last changed, then the optional ' +
      '`columns` (comma-separated, in the order given). The brands are `ids` (comma-separated, at ' +
      `most ${BRAND_EXPORT_MAX_IDS}, in the order given; an unknown id is brand.not-found) or ` +
      'every brand the list filter matches (`status`, `originCountry`, `createdFrom`, ' +
      '`createdTo`, `q` or its older name `search`, `sort`, `direction`; read as the list reads ' +
      `them), at most ${BRAND_EXPORT_MAX_ROWS}; more is batch.too-large with ` +
      '`details.total`. With the column `similar` at most ' +
      `${BRAND_EXPORT_MAX_PROPOSALS} of them may be proposals; more is batch.too-large with that ` +
      '`details.max`. The file streams as an attachment. CSV: a text cell that starts with = + - @ ' +
      'is written with a leading quote. XLSX: every cell is a string value, never a formula.',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({
    name: 'columns',
    required: false,
    description: `Any of: ${BRAND_EXPORT_COLUMNS.join(', ')}.`,
  })
  @ApiQuery({ name: 'ids', required: false, description: 'Comma-separated brand ids.' })
  @filterQueries()
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'search', required: false, deprecated: true, description: 'Older name of q.' })
  @ApiQuery({
    name: 'sort',
    required: false,
    enum: ['name', 'status', 'created', 'updated', 'products'],
  })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiOkResponse({
    description:
      'text/csv; charset=utf-8 (brands-<date>.csv) or ' +
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet (brands-<date>.xlsx), as an attachment',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async download(
    @Call() context: CallContext,
    @Res() response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<void> {
    const result = await this.exportBrands.execute(context, { ...query });
    if (!result.ok) {
      const error = refusal(result.error, response, context);
      this.#logExport(context, (error.getResponse() as { code: string }).code, error.getStatus());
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
      this.#logExport(context, finished ? 'ok' : 'client-gone', 200);
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#logExport(context, 'stream-failed', 500);
      response.destroy();
    }
  }

  @Get('images/:imageId/:size')
  @ReadsSession()
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', 'sandbox')
  @ApiOperation({
    summary: 'Read one rendition of a brand picture (admin preview)',
    description:
      'The same bytes as the public `catalog/brand-images` route, for the admin page preview ' +
      'through the panel relay (which forwards UUID ids only, never a Market in the path). ' +
      '`size` is l128 or l256 (logo, PNG) or h800 or h1600 (header, JPEG).',
  })
  @ApiParam({ name: 'imageId', format: 'uuid' })
  @ApiParam({ name: 'size', enum: ['l128', 'l256', 'h800', 'h1600'] })
  @ApiOkResponse({ description: 'image/png or image/jpeg bytes' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand-image.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async readImage(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('imageId') imageId: string,
    @Param('size') size: string,
  ): Promise<StreamableFile> {
    const result = await this.viewImage.execute(context, { imageId, size });
    const outcome = result.ok
      ? new StreamableFile(result.value.bytes, { type: result.value.contentType })
      : refusal(result.error, response, context);
    return this.settle('catalog.brand-image-read', context, outcome);
  }

  @Get(':brandId/similar')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the active brands similar to this brand',
    description:
      'Needs catalog.brand.read. Compares the name of this brand (any status) with the names and ' +
      'other spellings of the active brands: the same letters, one or two letters apart, one word ' +
      'more or less, or the same start. The nearest first, at most 5, with the total. A hint for ' +
      'the admin who decides on a proposal; it changes nothing.',
  })
  @ApiParam(BRAND_PARAM)
  @ApiOkResponse({ type: BrandSimilarBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async similar(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
  ): Promise<BrandSimilarBody> {
    const result = await this.similarBrands.execute(context, { brandId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BrandSimilarBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.brand-similar', context, outcome);
  }

  @Get(':brandId/merge-impact')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Preview what merging brands into this brand would do',
    description:
      'Needs catalog.brand.read. The brand of the path is the target. `sourceBrandIds` is a ' +
      "comma-separated list of 1 to 50 brands. For the request's Market: the products and sellers " +
      'that would move, the published products without a brand that would be linked (a proposal, or ' +
      'an archived brand), the spellings the target would take over, the Duplicates rows resolved ' +
      'and the public pages that would forward, and the sliders, showcases and brand page menu ' +
      'that would name the target, per source and summed. Changes nothing.',
  })
  @ApiParam(BRAND_PARAM)
  @ApiQuery({ name: 'sourceBrandIds', required: true, description: 'Comma-separated UUIDs.' })
  @ApiOkResponse({ type: BrandMergeImpactBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'brand.merge-target-not-active' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async impact(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
    @Query('sourceBrandIds') sourceBrandIds?: string,
  ): Promise<BrandMergeImpactBody> {
    const result = await this.mergeImpact.execute(context, {
      brandId,
      sourceBrandIds: sourceBrandIds ?? '',
    });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BrandMergeImpactBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.brand-merge-impact', context, outcome);
  }

  @Get(':brandId/merges')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read the merges of a brand',
    description:
      'Needs catalog.brand.read. The merges the brand took part in as source or target, newest ' +
      "first (at most 20), with the request's Market run, whether Undo is offered now, the later " +
      'merge that blocks it, and how many moved products would go back.',
  })
  @ApiParam(BRAND_PARAM)
  @ApiOkResponse({ type: BrandMergesBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async merges(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
  ): Promise<BrandMergesBody> {
    const result = await this.brandMerges.execute(context, { brandId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BrandMergesBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.brand-merges', context, outcome);
  }

  @Post('merges/:mergeId/undo')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Undo a brand merge',
    description:
      "Needs catalog.brand.edit. Within 30 days, in the request's Market: the products the merge " +
      'moved go back to the source while they still point at the target with the brand text they ' +
      'had then (the others stay and are counted as kept); a held seller notice is cancelled. When ' +
      'no other Market still stands on the merge, the source returns to its earlier status with ' +
      'its spellings, and its Duplicates rows open again. Refused when the target was merged into ' +
      'another brand since (brand-merge.later-merge-first, details.later {mergeId, brandId}).',
  })
  @ApiParam({ name: 'mergeId', description: 'The merge record. A UUID v7.' })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: BrandMergeUndoBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand-merge.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'brand-merge.already-undone, brand-merge.undo-expired, brand-merge.later-merge-first, ' +
      'brand.merge-not-current or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async undo(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('mergeId') mergeId: string,
    @Body() body: unknown,
  ): Promise<BrandMergeUndoBody> {
    const input = optionalClosedBody(request, body, []);
    let outcome: BrandMergeUndoBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.undoMerge.execute(context, { mergeId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandMergeUndoBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-merge-undo', context, outcome);
  }

  @Get(':brandId/history')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: "Read a brand's history",
    description:
      "Needs catalog.brand.read. The brand page's History card (brands v2 phase 5): the brand's " +
      "changes in the request's Market, newest first, from its audit rows: codes, flags and " +
      'counts, never a name or a spelling. Keyset paged: send `next` of the previous page as ' +
      '`after`; `limit` 1 to 50, default 20.',
  })
  @ApiParam(BRAND_PARAM)
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: BrandHistoryBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async history(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
    @Query('after') after?: string,
    @Query('limit') limit?: string,
  ): Promise<BrandHistoryBody> {
    const result = await this.brandHistory.execute(context, {
      brandId,
      ...(after === undefined ? {} : { after }),
      ...(limit === undefined ? {} : { limit: /^\d{1,3}$/.test(limit) ? Number(limit) : -1 }),
    });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BrandHistoryBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.brand-history', context, outcome);
  }

  @Get(':brandId')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read a brand',
    description:
      'Needs catalog.brand.read. A brand of any status with its aliases and the number of ' +
      "the request's Market products that use it.",
  })
  @ApiParam(BRAND_PARAM)
  @ApiOkResponse({ type: BrandDetailBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
  ): Promise<BrandDetailBody> {
    const result = await this.getBrand.execute(context, { brandId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BrandDetailBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.brand-get', context, outcome);
  }

  @Post()
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Create a brand',
    description:
      'Needs catalog.brand.edit. The brand is active at once and the admin is its approver. A ' +
      'name that is a near-duplicate of a live brand is refused (brand.near-duplicate, ' +
      'details.brands).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: BrandCreateRequest })
  @ApiCreatedResponse({ type: BrandWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'brand.slug-taken or brand.near-duplicate (details.brands)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async create(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BrandWrapBody> {
    const input = closedBody(request, body, ['name'], CONTENT_KEYS);
    let outcome: BrandWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.createBrand.execute(context, input);
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandWrapBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-create', context, outcome);
  }

  @Put(':brandId')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Replace the content of a brand',
    description:
      'Needs catalog.brand.edit. The whole content and the version the admin saw: a field left ' +
      'out is cleared. The slug changes only while the brand is a draft. An archived brand cannot ' +
      'be edited.',
  })
  @ApiParam(BRAND_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: BrandEditRequest })
  @ApiOkResponse({ type: BrandWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'conflict.stale, brand.archived, brand.slug-locked, brand.slug-taken or brand.near-duplicate',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async edit(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
    @Body() body: unknown,
  ): Promise<BrandWrapBody> {
    const input = closedBody(request, body, ['version', 'name'], CONTENT_KEYS);
    let outcome: BrandWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.editBrand.execute(context, { ...input, brandId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandWrapBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-edit', context, outcome);
  }

  @Put(':brandId/aliases')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Replace the other spellings of a brand',
    description:
      'Needs catalog.brand.edit. The whole list of other spellings (aliases) and the version the ' +
      'admin saw; spellings are compared apart from case and spaces. A new spelling must not be ' +
      'the brand name or a spelling another brand holds (brand.alias-taken with details.alias and ' +
      'details.brands). Adding past 20 spellings is brand.alias-limit; removing is always allowed. ' +
      "On an active brand, published products of the request's Market with no brand whose text is " +
      'a new spelling are linked to it (at most 1000 per save; `moreToLink` says more may match). ' +
      'A removed spelling unlinks nothing until the product is published again. The brand gets a ' +
      'new version. An archived brand is brand.archived.',
  })
  @ApiParam(BRAND_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: BrandAliasesRequest })
  @ApiOkResponse({ type: BrandAliasesBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'conflict.stale, brand.archived, brand.alias-limit (details.max) or brand.alias-taken ' +
      '(details.alias, details.brands)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async aliases(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
    @Body() body: unknown,
  ): Promise<BrandAliasesBody> {
    const input = closedBody(request, body, ['version', 'aliases']);
    let outcome: BrandAliasesBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.setAliases.execute(context, { ...input, brandId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandAliasesBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-aliases-set', context, outcome);
  }

  @Put(':brandId/page')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Save the whole brand page at once',
    description:
      'Needs catalog.brand.edit. The content, the translations, the search texts, the header focus ' +
      'point and the other spellings in one request with one version: all of it is saved or ' +
      'nothing. A part left out is untouched. `content` follows PUT /{brandId} (its field problems ' +
      'are named `content.<field>`) and `aliases` PUT /{brandId}/aliases. In `texts` a language ' +
      'that is not named keeps its text and `summary: null` removes it; the language must be one ' +
      "the Market writes texts in and not the brand's source language. Each part of the public " +
      'text is checked for blocked words. A save that changes nothing keeps the version.',
  })
  @ApiParam(BRAND_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: BrandPageSaveRequest })
  @ApiOkResponse({ type: BrandPageSaveBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'conflict.stale, conflict.retry, brand.archived, brand.slug-locked, brand.slug-taken, ' +
      'brand.near-duplicate (details.brands), brand.alias-limit (details.max) or ' +
      'brand.alias-taken (details.alias, details.brands)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async page(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
    @Body() body: unknown,
  ): Promise<BrandPageSaveBody> {
    const input = closedBody(
      request,
      body,
      ['version'],
      ['content', 'texts', 'seo', 'headerFocus', 'aliases'],
    );
    let outcome: BrandPageSaveBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.savePage.execute(context, { ...input, brandId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandPageSaveBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-page-save', context, outcome);
  }

  @Post(':brandId/archive')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Archive a brand',
    description:
      'Needs catalog.brand.edit. A draft or active brand becomes archived: its public page stops ' +
      'answering, and its other spellings are free for other brands. When products of the ' +
      "request's Market point at it, `products` must say what happens to them: `unlink` leaves " +
      'them without a brand, and the published ones show under Unlinked names (to move them to ' +
      'another brand, merge instead). Without it the answer is brand.products-choice-required ' +
      'with their number. This also turns down a seller proposal. An optional reason is kept on ' +
      "the brand for the proposing seller's notice.",
  })
  @ApiParam(BRAND_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: BrandArchiveRequest })
  @ApiOkResponse({ type: BrandArchiveBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'conflict.stale, brand.already-archived or brand.products-choice-required (details.products, ' +
      'details.sellers)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async archive(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
    @Body() body: unknown,
  ): Promise<BrandArchiveBody> {
    const input = closedBody(request, body, ['version'], ['reason', 'products']);
    let outcome: BrandArchiveBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.archiveBrand.execute(context, {
        brandId,
        version: input.version,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
        ...(input.products === undefined ? {} : { products: input.products }),
      });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandArchiveBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-archive', context, outcome);
  }

  @Post(':brandId/restore')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Restore an archived brand',
    description:
      'Needs catalog.brand.edit. A brand archived without a merge comes back with its other ' +
      'spellings: active, or a draft that waits for a decision when it is a seller proposal that ' +
      'was never approved (the seller gets a panel notice). Its products do not come back: ' +
      "`unlinked` counts the published ones of the request's Market that wait under Unlinked " +
      'names. A merged brand comes back only through the Undo of its merge.',
  })
  @ApiParam(BRAND_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: BrandVersionRequest })
  @ApiOkResponse({ type: BrandRestoreBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'conflict.stale, conflict.retry, brand.not-archived, brand.restore-merged, brand.alias-taken ' +
      '(details.alias and details.brands: another brand took the name or a spelling) or ' +
      'brand.proposal-limit (details.max: the seller already has that many proposals waiting)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async restore(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
    @Body() body: unknown,
  ): Promise<BrandRestoreBody> {
    const input = closedBody(request, body, ['version']);
    let outcome: BrandRestoreBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.restoreBrand.execute(context, { brandId, version: input.version });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandRestoreBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-restore', context, outcome);
  }

  @Post(':brandId/approve')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Approve a draft brand',
    description:
      "Needs catalog.brand.edit. A seller's proposal becomes active: its public page answers and " +
      'product values that name it resolve to it.',
  })
  @ApiParam(BRAND_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: BrandVersionRequest })
  @ApiOkResponse({ type: BrandWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'conflict.stale or brand.not-draft' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async approve(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
    @Body() body: unknown,
  ): Promise<BrandWrapBody> {
    const input = closedBody(request, body, ['version']);
    let outcome: BrandWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.approveBrand.execute(context, { brandId, version: input.version });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandWrapBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-approve', context, outcome);
  }

  @Post(':brandId/merge')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Merge brands into this brand',
    description:
      'Needs catalog.brand.edit. The brand of the path is the target and must be active. Each ' +
      "source brand is archived; the request's Market products that pointed at it point at the " +
      'target; its name and aliases become aliases of the target. Extra `aliases` are recorded ' +
      'too. A source archived without a merge is taken only by the brand that took its name or a ' +
      'spelling since (a refused Restore), else brand.merge-source-archived; it stays archived. ' +
      'Brands are shared by every Market, so the same merge run by an admin of another ' +
      "Market moves that Market's products. The merge queue rows of the sources are resolved.",
  })
  @ApiParam(BRAND_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: BrandMergeRequest })
  @ApiOkResponse({ type: BrandMergeBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'brand.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'brand.merge-target-not-active, brand.merge-source-archived, brand.alias-taken (details.brands) or conflict.stale',
  })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: 'brand.merge-into-itself' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async merge(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('brandId') brandId: string,
    @Body() body: unknown,
  ): Promise<BrandMergeBody> {
    const input = closedBody(request, body, [], ['sourceBrandIds', 'aliases']);
    let outcome: BrandMergeBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.mergeBrands.execute(context, { ...input, brandId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BrandMergeBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.brand-merge', context, outcome);
  }

  #logExport(context: CallContext, outcome: string, status: number): void {
    this.#logger[status >= 500 ? 'warn' : 'log']({
      msg: 'catalog.brand-export',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  private settle<T extends object>(
    msg: string,
    context: CallContext,
    outcome: T | HttpException,
  ): T {
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg,
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
