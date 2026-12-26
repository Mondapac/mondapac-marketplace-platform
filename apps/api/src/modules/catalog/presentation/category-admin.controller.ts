import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CategoryChangeSlug } from '../application/use-cases/category-change-slug.use-case';
import { CategoryCreate } from '../application/use-cases/category-create.use-case';
import { CategoryDiscard } from '../application/use-cases/category-discard.use-case';
import { CategoryEditDetails } from '../application/use-cases/category-edit-details.use-case';
import { CategoryHide } from '../application/use-cases/category-hide.use-case';
import { CategoryMove } from '../application/use-cases/category-move.use-case';
import { CategoryMerge } from '../application/use-cases/category-merge.use-case';
import { CategoryMoveProducts } from '../application/use-cases/category-move-products.use-case';
import { CategoryMoveProductsProgress } from '../application/use-cases/category-move-products-progress.use-case';
import { CategoryArchive } from '../application/use-cases/category-archive.use-case';
import { CategoryReorder } from '../application/use-cases/category-reorder.use-case';
import { CategoryShow } from '../application/use-cases/category-show.use-case';
import { CategoryAdminGet } from '../application/use-cases/category-admin-get.use-case';
import { CategoryAdminTree } from '../application/use-cases/category-admin-tree.use-case';
import { CategoryImpact } from '../application/use-cases/category-impact.use-case';
import { CategoryImageRead } from '../application/use-cases/category-image-read.use-case';
import { CategoryImageRemove } from '../application/use-cases/category-image-remove.use-case';
import { CategoryImageSet } from '../application/use-cases/category-image-set.use-case';
import { CategoryAgeRuleRemove } from '../application/use-cases/category-age-rule-remove.use-case';
import { CategoryAgeRuleSet } from '../application/use-cases/category-age-rule-set.use-case';
import { CategoryAgeRulesRead } from '../application/use-cases/category-age-rules-read.use-case';
import { CategoryChangeExport } from '../application/use-cases/category-change-export.use-case';
import { CategoryChangeList } from '../application/use-cases/category-change-list.use-case';
import { CategoryRevisionList } from '../application/use-cases/category-revision-list.use-case';
import { AttributeChangeListBody, AttributeRevisionListBody } from './attribute-admin.dto';
import {
  CategoryAgeRuleRemoveRequest,
  CategoryAgeRuleSetRequest,
  CategoryAgeRulesBody,
  CategoryChangeSlugRequest,
  CategoryCreateRequest,
  CategoryDetailBody,
  CategoryEditDetailsRequest,
  CategoryEditDetailsWrapBody,
  CategoryImageSetRequest,
  CategoryImageWriteBody,
  CategoryImpactBody,
  CategoryReorderRequest,
  CategoryTreeBody,
  CategoryArchiveRequest,
  CategoryDiscardRequest,
  CatalogueProposalBody,
  CategoryMergeRequest,
  CategoryMoveRequest,
  CategoryMoveProductsProgressBody,
  CategoryMoveProductsRequest,
  CategoryMoveProductsStartedBody,
  CategoryTreeVersionRequest,
  CategoryVersionRequest,
  CategoryWriteWrapBody,
} from './category-admin.dto';
import { answered, closedBody, numericQuery, refusalWith, type Refusal } from './http-answers';
import { writeChunks } from './write-chunks';
import { ApiErrorBody } from './platform-product.dto';

/**
 * The HTTP status of each refusal of the admin category read routes (categories package C1). A
 * malformed request is 400; an unknown, malformed or other-Market category id is 404 with the same
 * body; a tree that cannot be built is 503, like a missing dependency.
 */
export const CATEGORY_ADMIN_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'category.not-found': 404,
  'revision.not-found': 404,
  'batch.too-large': 413,
  'category.parent-not-found': 404,
  'conflict.stale': 409,
  'category.slug-taken': 409,
  'category.slug-unchanged': 409,
  'category.sibling-name-taken': 409,
  'category.already-hidden': 409,
  'category.not-hidden': 409,
  'category.parent-hidden': 409,
  'category.not-editable': 409,
  'category.reorder-edge': 409,
  'category.not-discardable': 409,
  'image.not-found': 404,
  'file.too-large': 413,
  'file.unsupported-type': 415,
  'file.too-many-pixels': 422,
  'file.too-small': 422,
  'file.unreadable': 422,
  'category.target-not-found': 404,
  'category.move-unchanged': 409,
  'category.cycle': 422,
  'category.has-subcategories': 409,
  'category.only-platform-category': 422,
  'category.products-on-upper-level': 422,
  'category.impact-too-large': 422,
  'category.level-not-allowed': 422,
  'category.no-products': 409,
  'category.move-in-progress': 409,
  'category.referenced-by-policy': 409,
  'category.tax-changes': 409,
  'category.tax-rule-unchanged': 409,
  'category.tax-draft-not-needed': 409,
  'category.tax-draft-not-found': 404,
  'tax.second-admin-no-step': 409,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'age-rule.region-unknown': 422,
  'category.check-unavailable': 503,
  'category.depth-exceeded': 422,
  'category.required-locale-missing': 422,
  'category.cascade-too-large': 422,
  'category.claim-word': 422,
  'category.locale-uncheckable': 422,
  'catalog.categories-unavailable': 503,
  'claim-text.check-unavailable': 503,
  'access.unavailable': 503,
});

const refusal = (error: Refusal, response: Response, context?: CallContext): HttpException =>
  refusalWith(
    CATEGORY_ADMIN_STATUS,
    error,
    response,
    context,
    'catalog.category-admin-unmapped-refusal',
  );

/**
 * The image upload arrives as bytes (its body parser takes a larger limit than the JSON one, see
 * `configure-app.ts`); anything that is not a JSON object stays as it is and `closedBody` refuses it.
 */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const CATEGORY_PARAM = { name: 'categoryId', description: 'The category. A UUID v7.' };
const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const EDITS =
  'Needs catalog.category-tree.edit; refused in an acting-as session. A structural write names ' +
  'the tree version the page read (`conflict.stale` when another admin changed the tree).';
const RESTRUCTURES =
  'Needs the protected key catalog.category-tree.restructure; refused in an acting-as session. ' +
  'Names the tree version the page read and a reason note. Certificate rules are checked first.';
const REVIEWED_AFTER =
  'It goes live at once and is reviewed after in Admin Inbox › System requests (area catalogue, ' +
  'on by default): where the Market reviews it, `note` (1 to 500 characters; a restructure uses ' +
  'its reason note when none is given) is required and `request` names the review it opened. A ' +
  'rejected change is undone while the category still holds it.';
const WAITS_FOR_APPROVAL =
  'Where the Market reviews area catalogue (Admin Inbox › System requests) it waits for a second ' +
  "admin's approval: `note` (1 to 500 characters; a restructure uses its reason note when none " +
  'is given) is required, the checks run as for the action, and the answer is 202 ' +
  '`{request: {id, number}}` with nothing changed; 409 system-requests.already-pending ' +
  '(details.pendingNumber) while another proposal of the category waits.';
const RESTRUCTURE_409 =
  'conflict.stale, category.not-editable, category.move-unchanged, category.has-subcategories, ' +
  'category.sibling-name-taken (details.fields), category.referenced-by-policy ' +
  '(details.typeCodes) or category.tax-changes (details.total: live categories that would inherit ' +
  'another tax rule)';
const RESTRUCTURE_422 =
  'category.cycle, category.depth-exceeded (details.max), category.products-on-upper-level or ' +
  'category.only-platform-category (details.total), category.impact-too-large (details.max)';
const RESTRUCTURE_503 = 'category.check-unavailable or access.unavailable';
const WRITE_422 =
  'category.claim-word or category.locale-uncheckable (details.fields), ' +
  'category.required-locale-missing (details.fields), category.depth-exceeded or ' +
  'category.cascade-too-large (details.max)';

/**
 * The platform category tree for the admin panel, read only (categories package C1): the whole
 * tree, one category with its history, and the impact of a structural change. Every route reads the
 * admin session of the request's Market and needs `catalog.category-tree.view`; the write routes
 * arrive with C3 and C4. Thin adapters: each calls one use case through its gate and maps the answer
 * to the error format `{ statusCode, code, details? }`. A category of another Market is not found.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@Controller('catalog/admin/categories')
export class CategoryAdminController {
  readonly #logger = new Logger('CategoryAdminController');

  constructor(
    private readonly tree: CategoryAdminTree,
    private readonly getCategory: CategoryAdminGet,
    private readonly impact: CategoryImpact,
    private readonly createCategory: CategoryCreate,
    private readonly editDetails: CategoryEditDetails,
    private readonly reorderCategory: CategoryReorder,
    private readonly hideCategory: CategoryHide,
    private readonly showCategory: CategoryShow,
    private readonly changeSlug: CategoryChangeSlug,
    private readonly discardCategory: CategoryDiscard,
    private readonly setImage: CategoryImageSet,
    private readonly removeImage: CategoryImageRemove,
    private readonly readImage: CategoryImageRead,
    private readonly readAgeRules: CategoryAgeRulesRead,
    private readonly setAgeRule: CategoryAgeRuleSet,
    private readonly removeAgeRule: CategoryAgeRuleRemove,
    private readonly moveCategory: CategoryMove,
    private readonly mergeCategory: CategoryMerge,
    private readonly archiveCategory: CategoryArchive,
    private readonly moveProducts: CategoryMoveProducts,
    private readonly moveProductsProgress: CategoryMoveProductsProgress,
    private readonly listRevisions: CategoryRevisionList,
    private readonly listChanges: CategoryChangeList,
    private readonly exportChanges: CategoryChangeExport,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the whole category tree',
    description:
      'Needs catalog.category-tree.view. Every category in any status, depth first, with names by ' +
      'locale, depth, position, and the counts of live products and Offers. The counts are ' +
      'bounded at 10 seconds; `complete: false` means "at least". `actions` says what the caller ' +
      'may do on the page. Each row carries its effective feature set (own or inherited from the ' +
      'nearest ancestor that holds one); `featureSetId` keeps only the rows that end up with it.',
  })
  @ApiQuery({
    name: 'featureSetId',
    required: false,
    description: 'Only the categories whose effective feature set is this one. A UUID.',
  })
  @ApiOkResponse({ type: CategoryTreeBody })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description: 'validation.failed (details.fields): an unknown query key or a malformed id',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or catalog.categories-unavailable',
  })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<CategoryTreeBody> {
    const result = await this.tree.execute(context, query);
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as CategoryTreeBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.category-admin-tree', context, outcome);
  }

  @Get(':categoryId/impact')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'See what a change to a category would touch',
    description:
      'Needs catalog.category-tree.view. Published products in the subtree, their Offers, listed ' +
      'Offers and Offers with an active certification tag; with `targetId`, the products whose ' +
      'feature set would change. For an archive, and a move or merge with `targetId`, `blockers` ' +
      'names what would refuse the change now (the same checks it runs before writing, the ' +
      'certificate rules included), so the dialog says so before a reason is typed. Advisory: a ' +
      'change re-checks its own guards. Bounded at 10 seconds; `complete: false` means "at least".',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiQuery({ name: 'action', required: true, enum: ['move', 'merge', 'archive'] })
  @ApiQuery({
    name: 'targetId',
    required: false,
    description:
      'Move: the new parent id, or `top` for a department; merge: the target id. Adds ' +
      '`featureSetChanges` and `blockers`. Not taken with archive.',
  })
  @ApiOkResponse({ type: CategoryImpactBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or catalog.categories-unavailable',
  })
  async readImpact(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Query('action') action: unknown,
    @Query('targetId') targetId: unknown,
  ): Promise<CategoryImpactBody> {
    const result = await this.impact.execute(context, {
      categoryId,
      action,
      ...(targetId === undefined ? {} : { targetId: targetId === 'top' ? null : targetId }),
    });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as CategoryImpactBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.category-impact', context, outcome);
  }

  @Get(':categoryId/revisions')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the revisions of a category',
    description:
      'Needs catalog.category-tree.view. Newest first, each with who, when, its source (seed or ' +
      'admin), a summary of counts per group (settings, keywords added or removed, ' +
      'translations) and whether it is a bulk change (more than 20 changes). What changed is ' +
      'derived from the revision before. Keyset paged: `after` is the `next` of the last page, ' +
      '`limit` 1 to 50 (default 20); `bulkOnly=true` keeps only bulk changes. The author is an ' +
      'admin display name for any admin, never an address.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'bulkOnly', required: false })
  @ApiOkResponse({ type: AttributeRevisionListBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async revisions(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<AttributeRevisionListBody> {
    const result = await this.listRevisions.execute(context, { ...query, categoryId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as AttributeRevisionListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.category-revision-list', context, outcome);
  }

  @Get(':categoryId/changes')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the changes of every revision of a category',
    description:
      'Needs catalog.category-tree.view. One row per change, newest revision first (the Changes ' +
      'view). Filters: `group`, `q`, `revision`, `from` and `to` (YYYY-MM-DD, UTC). The list ' +
      'query contract: `sort` (revision), `direction`, `page`, `pageSize` (1 to 200, default 25) ' +
      'and `paging` (`pages` with a total, `prev-next` without). More than 10,000 matching ' +
      'changes are refused (validation.failed on `q`): narrow the filter.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiQuery({ name: 'group', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'revision', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'sort', required: false })
  @ApiQuery({ name: 'direction', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false })
  @ApiOkResponse({ type: AttributeChangeListBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'category.not-found or revision.not-found',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async changes(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<AttributeChangeListBody> {
    const result = await this.listChanges.execute(context, {
      ...numericQuery(query),
      categoryId,
    });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as AttributeChangeListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.category-change-list', context, outcome);
  }

  @Get(':categoryId/changes/export')
  @ReadsSession()
  @ApiOperation({
    summary: 'Export the changes of a category as a file',
    description:
      'Needs catalog.category-tree.view. The rows of the Changes view for the same filter, ' +
      'newest revision first, as `format` csv (the default) or xlsx. More than 20,000 rows are ' +
      'refused whole as batch.too-large, never cut. CSV: a text cell that starts with = + - @ is ' +
      'written with a leading quote. XLSX: every cell is a string value, never a formula. An ' +
      'attachment.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'group', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'revision', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'sort', required: false })
  @ApiQuery({ name: 'direction', required: false })
  @ApiOkResponse({
    description:
      'text/csv; charset=utf-8 (category-changes-<date>.csv) or ' +
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet (.xlsx), as an attachment',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'category.not-found or revision.not-found',
  })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async changesExport(
    @Call() context: CallContext,
    @Res() response: Response,
    @Param('categoryId') categoryId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<void> {
    const result = await this.exportChanges.execute(context, { ...query, categoryId });
    if (!result.ok) {
      const error = refusal(result.error, response, context);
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
      response.destroy();
    }
  }

  @Get(':categoryId')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read a category',
    description:
      'Needs catalog.category-tree.view. A category of any status with its path, counts, ' +
      'revision history (newest first, at most 200), the required locales it lacks, and the ' +
      'actions the caller may take on it.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiOkResponse({ type: CategoryDetailBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or catalog.categories-unavailable',
  })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
  ): Promise<CategoryDetailBody> {
    const result = await this.getCategory.execute(context, { categoryId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as CategoryDetailBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.category-admin-get', context, outcome);
  }

  @Post()
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Add a category',
    description:
      `${EDITS} Created hidden, last among its siblings; Show makes it live. The default-locale ` +
      'name is required; every text passes the claim-word check and a language the check cannot ' +
      `read is refused. ${REVIEWED_AFTER}`,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryCreateRequest })
  @ApiCreatedResponse({ type: CategoryWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.parent-not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale, category.slug-taken or category.sibling-name-taken',
  })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: WRITE_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim-text.check-unavailable',
  })
  async create(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<CategoryWriteWrapBody> {
    return this.write('catalog.category-create', context, response, request, body, {
      keys: ['slug', 'texts', 'treeVersion'],
      optional: ['parentId', 'seo', 'showInMenu', 'note'],
      run: (input) => this.createCategory.execute(context, input),
    });
  }

  @Patch(':categoryId')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Save the details of a category',
    description:
      `${EDITS} Not structural: it names the category version the admin saw. The whole content ` +
      'is sent; a locale or field left out is cleared. Saved as the next revision. It goes live ' +
      'at once and is reviewed after in Admin Inbox › System requests (area catalogue, on by ' +
      'default): where the Market reviews it, `note` (1 to 500 characters) is required (400 on ' +
      'note otherwise) and `request` names the review the save opened. A rejected edit is restored.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryEditDetailsRequest })
  @ApiOkResponse({ type: CategoryEditDetailsWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale, category.not-editable or category.sibling-name-taken',
  })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: WRITE_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim-text.check-unavailable',
  })
  async edit(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryEditDetailsWrapBody> {
    return this.write<CategoryEditDetailsWrapBody>(
      'catalog.category-edit-details',
      context,
      response,
      request,
      body,
      {
        keys: ['version', 'texts'],
        optional: ['seo', 'showInMenu', 'imageId', 'note'],
        run: (input) => this.editDetails.execute(context, { ...input, categoryId }),
      },
    );
  }

  @Post(':categoryId/reorder')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Move a category up or down, or to a chosen place, among its siblings',
    description:
      `${EDITS} With \`direction\` it swaps places with the neighbour; category.reorder-edge at ` +
      'the end of the list. With `index` (0-based, among the live siblings) it goes to that place ' +
      'in one call and the siblings in between shift by one; category.move-unchanged when it is ' +
      'already there, validation.failed (index, range) past the end, category.cascade-too-large ' +
      `(details.max) when more than 100 siblings would shift. Give one of the two. ${REVIEWED_AFTER}`,
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryReorderRequest })
  @ApiOkResponse({ type: CategoryWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'conflict.stale, category.not-editable, category.reorder-edge or category.move-unchanged',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'category.cascade-too-large (details.max)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async reorder(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryWriteWrapBody> {
    return this.write('catalog.category-reorder', context, response, request, body, {
      keys: ['treeVersion'],
      optional: ['direction', 'index', 'note'],
      run: (input) => this.reorderCategory.execute(context, { ...input, categoryId }),
    });
  }

  @Post(':categoryId/hide')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Hide a category',
    description:
      `${EDITS} The category and its active descendants leave the menu and the category page; ` +
      'products stay on sale. Show brings back exactly the ones this Hide hid.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryTreeVersionRequest })
  @ApiOkResponse({ type: CategoryWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale, category.already-hidden or category.not-editable',
  })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: WRITE_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async hide(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryWriteWrapBody> {
    return this.write('catalog.category-hide', context, response, request, body, {
      keys: ['treeVersion'],
      optional: [],
      run: (input) => this.hideCategory.execute(context, { ...input, categoryId }),
    });
  }

  @Post(':categoryId/show')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Show a hidden category',
    description:
      `${EDITS} Needs a name in every required language and an active parent. This is how a new ` +
      'category goes live.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryTreeVersionRequest })
  @ApiOkResponse({ type: CategoryWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'conflict.stale, category.not-hidden, category.parent-hidden or category.not-editable',
  })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: WRITE_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async show(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryWriteWrapBody> {
    return this.write('catalog.category-show', context, response, request, body, {
      keys: ['treeVersion'],
      optional: [],
      run: (input) => this.showCategory.execute(context, { ...input, categoryId }),
    });
  }

  @Post(':categoryId/change-slug')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Change the URL name of a category',
    description:
      `${EDITS} The old URL name goes into the slug history and redirects (301); no other ` +
      'category may take it for 12 months. The new one passes the claim-word check.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryChangeSlugRequest })
  @ApiOkResponse({ type: CategoryWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'conflict.stale, category.slug-taken, category.slug-unchanged or category.not-editable',
  })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: WRITE_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim-text.check-unavailable',
  })
  async changeUrlName(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryWriteWrapBody> {
    return this.write('catalog.category-change-slug', context, response, request, body, {
      keys: ['slug', 'treeVersion'],
      optional: [],
      run: (input) => this.changeSlug.execute(context, { ...input, categoryId }),
    });
  }

  @Post(':categoryId/discard')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Discard a category that never went live',
    description:
      `${EDITS} Only a hidden category an admin created, never showed, with no child and no ` +
      `product revision that named it. It is archived, never deleted. ${WAITS_FOR_APPROVAL}`,
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryDiscardRequest })
  @ApiAcceptedResponse({ type: CatalogueProposalBody })
  @ApiOkResponse({ type: CategoryWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale or category.not-discardable',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async discard(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryWriteWrapBody> {
    return this.write('catalog.category-discard', context, response, request, body, {
      keys: ['treeVersion'],
      optional: ['note'],
      run: (input) => this.discardCategory.execute(context, { ...input, categoryId }),
    });
  }

  @Get(':categoryId/images/:imageId/:size')
  @ReadsSession()
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', 'sandbox')
  @ApiOperation({
    summary: 'Read one rendition of a category image',
    description:
      'Needs catalog.category-tree.view. Any status. `size` is thumb, medium or large; `imageId` ' +
      "is the category's current image. The answer is an image/jpeg written by the server.",
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiParam({ name: 'imageId', format: 'uuid' })
  @ApiParam({ name: 'size', enum: ['thumb', 'medium', 'large'] })
  @ApiOkResponse({ description: 'image/jpeg bytes' })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'image.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async readImageFile(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Param('imageId') imageId: string,
    @Param('size') size: string,
  ): Promise<StreamableFile> {
    const result = await this.readImage.execute(context, { categoryId, imageId, size });
    const outcome = result.ok
      ? new StreamableFile(result.value.bytes, { type: result.value.contentType })
      : refusal(result.error, response, context);
    return this.settle('catalog.category-image-read', context, outcome);
  }

  @Put(':categoryId/image')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Set or replace the image of a category',
    description:
      'Needs catalog.category-tree.edit; refused in an acting-as session. Names the category ' +
      'version the admin saw. The picture is decoded and written again as three metadata-free ' +
      'JPEG renditions; the upload itself is not kept. The old image is removed. Not structural.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryImageSetRequest })
  @ApiOkResponse({ type: CategoryImageWriteBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale or category.not-editable',
  })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'file.too-large' })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'file.too-small, file.too-many-pixels or file.unreadable',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'file.unsupported-type' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async putImage(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryImageWriteBody> {
    return this.write('catalog.category-image-set', context, response, request, jsonOf(body), {
      keys: ['version', 'data'],
      optional: [],
      run: (input) => this.setImage.execute(context, { ...input, categoryId }),
    });
  }

  @Post(':categoryId/image/remove')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Remove the image of a category',
    description:
      'Needs catalog.category-tree.edit; refused in an acting-as session. Names the category ' +
      'version the admin saw. A category with no image answers as it is. Not structural.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryVersionRequest })
  @ApiOkResponse({ type: CategoryImageWriteBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale or category.not-editable',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async postRemoveImage(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryImageWriteBody> {
    return this.write('catalog.category-image-remove', context, response, request, body, {
      keys: ['version'],
      optional: [],
      run: (input) => this.removeImage.execute(context, { ...input, categoryId }),
    });
  }

  @Get(':categoryId/age-rules')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read the age rules of a category',
    description:
      'Needs catalog.category-tree.view. The minimum buyer age the category carries for the whole ' +
      'Market or a region (state), and the rules a product in it is under (its own and those of ' +
      'its ancestors, the highest age per region). `regions` lists the codes a rule may name.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiOkResponse({ type: CategoryAgeRulesBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async readAgeRulesOf(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
  ): Promise<CategoryAgeRulesBody> {
    const result = await this.readAgeRules.execute(context, { categoryId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as CategoryAgeRulesBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.category-age-rules-read', context, outcome);
  }

  @Put(':categoryId/age-rules')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Set the age rule of a category',
    description:
      'Needs catalog.category-tree.edit; refused in an acting-as session. Sets the minimum buyer ' +
      'age (16, 18 or 21) for the whole Market or one region (state); a second set for the same ' +
      'place replaces the age. Products inherit it. Not structural: the category version does not ' +
      'change.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryAgeRuleSetRequest })
  @ApiOkResponse({ type: CategoryAgeRulesBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'category.not-editable' })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: 'age-rule.region-unknown' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async putAgeRule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryAgeRulesBody> {
    return this.write<CategoryAgeRulesBody>(
      'catalog.category-age-rule-set',
      context,
      response,
      request,
      jsonOf(body),
      {
        keys: ['minimumAge'],
        optional: ['regionCode'],
        run: (input) => this.setAgeRule.execute(context, { ...input, categoryId }),
      },
    );
  }

  @Post(':categoryId/age-rules/remove')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Remove the age rule of a category',
    description:
      'Needs catalog.category-tree.edit; refused in an acting-as session. Removes the rule the ' +
      'category itself carries for the whole Market or one region. The rules of its ancestors ' +
      'still apply. A rule that is not there answers as the category stands.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryAgeRuleRemoveRequest })
  @ApiOkResponse({ type: CategoryAgeRulesBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'category.not-editable' })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: 'age-rule.region-unknown' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async postRemoveAgeRule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryAgeRulesBody> {
    return this.write<CategoryAgeRulesBody>(
      'catalog.category-age-rule-remove',
      context,
      response,
      request,
      body,
      {
        keys: [],
        optional: ['regionCode'],
        run: (input) => this.removeAgeRule.execute(context, { ...input, categoryId }),
      },
    );
  }

  @Post(':categoryId/move')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Move a category under a new parent',
    description:
      `${RESTRUCTURES} The category and its subcategories go under the new parent (null: a ` +
      `department), last among its children. Badges under it are checked again. ${REVIEWED_AFTER} ` +
      'A move that changes the tax rule a live category inherits also needs the key ' +
      'catalog.category-tax.manage, `taxDraftId` from POST move/tax-draft, and a two-step code ' +
      "given for the draft's `subject` (action catalog.category-tax.change).",
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryMoveRequest })
  @ApiOkResponse({ type: CategoryWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description:
      'category.not-found, category.parent-not-found or category.tax-draft-not-found (unknown, used, ' +
      "older than 30 minutes or another admin's)",
  })
  @ApiConflictResponse({ type: ApiErrorBody, description: RESTRUCTURE_409 })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: RESTRUCTURE_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: RESTRUCTURE_503 })
  async move(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryWriteWrapBody> {
    return this.write('catalog.category-move', context, response, request, body, {
      keys: ['treeVersion', 'parentId', 'reason'],
      optional: ['note', 'taxDraftId'],
      run: (input) => this.moveCategory.execute(context, { ...input, categoryId }),
    });
  }

  @Post(':categoryId/merge')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Merge a category into another',
    description:
      `${RESTRUCTURES} Its subcategories move to the target; its products and old address now ` +
      `resolve to the target. Badges under it are checked again. ${WAITS_FOR_APPROVAL}`,
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryMergeRequest })
  @ApiAcceptedResponse({ type: CatalogueProposalBody })
  @ApiOkResponse({ type: CategoryWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'category.not-found or category.target-not-found',
  })
  @ApiConflictResponse({ type: ApiErrorBody, description: RESTRUCTURE_409 })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: RESTRUCTURE_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: RESTRUCTURE_503 })
  async merge(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryWriteWrapBody> {
    return this.write('catalog.category-merge', context, response, request, body, {
      keys: ['treeVersion', 'targetId', 'reason'],
      optional: ['note'],
      run: (input) => this.mergeCategory.execute(context, { ...input, categoryId }),
    });
  }

  @Post(':categoryId/archive')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Archive a category',
    description:
      `${RESTRUCTURES} Terminal: there is no restore (Hide pauses a category). Only a category ` +
      'with no live subcategory, and never one that is the only category of a live product. ' +
      WAITS_FOR_APPROVAL,
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryArchiveRequest })
  @ApiAcceptedResponse({ type: CatalogueProposalBody })
  @ApiOkResponse({ type: CategoryWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: RESTRUCTURE_409 })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: RESTRUCTURE_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: RESTRUCTURE_503 })
  async archive(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryWriteWrapBody> {
    return this.write('catalog.category-archive', context, response, request, body, {
      keys: ['treeVersion', 'reason'],
      optional: ['note'],
      run: (input) => this.archiveCategory.execute(context, { ...input, categoryId }),
    });
  }

  @Post(':categoryId/move-products')
  @HttpCode(202)
  @ReadsSession()
  @ApiOperation({
    summary: 'Move the products of a category to another category',
    description:
      'Needs the protected key catalog.category-tree.restructure and catalog.product.approve; ' +
      'refused in an acting-as session. Starts a job that gives every published product of the ' +
      'category an admin revision naming the target, published at once (the target becomes ' +
      'primary when the category was), audits it and emails the seller. The target is on level 3 ' +
      'up to the Market depth. The job makes one pass over the category: a product published ' +
      'into it after the pass is not moved. A seller email that cannot be sent is retried for ' +
      'about 75 minutes and then given up, so the job always ends. Read the progress with GET on ' +
      `the same path. ${WAITS_FOR_APPROVAL}`,
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryMoveProductsRequest })
  @ApiAcceptedResponse({
    type: CategoryMoveProductsStartedBody,
    description:
      'The job started; or, where the move waits for approval, `{request}` (CatalogueProposalBody).',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'category.not-found or category.target-not-found',
  })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'category.move-unchanged, category.not-editable, category.no-products or category.move-in-progress',
  })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: 'category.level-not-allowed' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'catalog.categories-unavailable or access.unavailable',
  })
  async startMoveProducts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryMoveProductsStartedBody> {
    return this.write<CategoryMoveProductsStartedBody>(
      'catalog.category-move-products',
      context,
      response,
      request,
      body,
      {
        keys: ['targetId', 'reason'],
        optional: ['note'],
        run: (input) => this.moveProducts.execute(context, { ...input, categoryId }),
      },
    );
  }

  @Get(':categoryId/move-products')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Progress of the jobs that move the products of a category',
    description:
      'Needs catalog.category-tree.view. The newest jobs with state and counts; ids and numbers only.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiOkResponse({ type: CategoryMoveProductsProgressBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  async readMoveProductsProgress(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
  ): Promise<CategoryMoveProductsProgressBody> {
    const result = await this.moveProductsProgress.execute(context, { categoryId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as CategoryMoveProductsProgressBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.category-move-products-progress', context, outcome);
  }

  private async write<T extends object = CategoryWriteWrapBody>(
    msg: string,
    context: CallContext,
    response: Response,
    request: Request,
    body: unknown,
    spec: {
      readonly keys: readonly string[];
      readonly optional: readonly string[];
      readonly run: (
        input: Record<string, unknown>,
      ) => Promise<{ ok: true; value: unknown } | { ok: false; error: Refusal }>;
    },
  ): Promise<T> {
    const input = closedBody(request, body, spec.keys, spec.optional);
    let outcome: T | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await spec.run(input);
      outcome = result.ok
        ? answered<T>(response, result.value)
        : refusal(result.error, response, context);
    }
    return this.settle(msg, context, outcome);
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
