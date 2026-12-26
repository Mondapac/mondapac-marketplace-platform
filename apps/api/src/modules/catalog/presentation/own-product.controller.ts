import type { CategoryPickerAnswer } from '../application/use-cases/own-category-picker.use-case';
import { OwnCategoryPicker } from '../application/use-cases/own-category-picker.use-case';
import { OwnPlatformProductSearch } from '../application/use-cases/own-platform-product-search.use-case';
import {
  Body,
  Controller,
  Delete,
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
  ApiExtraModels,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { parseId } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { OwnProductAddSizes } from '../application/use-cases/own-product-add-sizes.use-case';
import { OwnProductCreate } from '../application/use-cases/own-product-create.use-case';
import { OwnProductDelete } from '../application/use-cases/own-product-delete.use-case';
import { OwnProductOptions as OwnProductOptionsUseCase } from '../application/use-cases/own-product-options.use-case';
import { OwnProductSaveDraft } from '../application/use-cases/own-product-save-draft.use-case';
import { OwnProductSetOwnBrand } from '../application/use-cases/own-product-set-own-brand.use-case';
import { OwnProductSubmit } from '../application/use-cases/own-product-submit.use-case';
import { OwnProductRead } from '../application/use-cases/own-product-read.use-case';
import { OwnProductRevisionHistory } from '../application/use-cases/own-product-revision-history.use-case';
import { ProductRevisionHistoryBody } from './product-review.dto';
import {
  EXPORT_FORMATS,
  OWN_EXPORT_COLUMNS,
  OWN_EXPORT_MAX_IDS,
  OWN_EXPORT_MAX_ROWS,
  OwnProductsExport,
} from '../application/use-cases/own-products-export.use-case';
import {
  OWN_LISTED_STATUSES,
  OWN_PAGE_SIZES,
  OWN_PRODUCT_SORTS,
  OWN_PRODUCT_VIEWS,
  OwnProductsList,
} from '../application/use-cases/own-products-list.use-case';
import { closedBody, pageQuery, refusalWith, type Refusal } from './http-answers';
import {
  OwnProductList,
  OwnProductOptions,
  OwnProductPageList,
  OwnProductView,
  PlatformSearchPage,
} from './own-reads.dto';
import {
  AddSizesDone,
  AddSizesRequest,
  ApiErrorBody,
  PlatformProductDraftSaved,
  PlatformProductSaveDraftRequest,
  PlatformProductSubmitRequest,
  PlatformProductSubmitted,
} from './platform-product.dto';
import {
  OwnProductCreated,
  OwnProductDeleted,
  OwnProductCreateRequest,
  OwnProductOwnBrandRequest,
  OwnProductOwnBrandSet,
} from './own-offer.dto';
import { PLATFORM_PRODUCT_STATUS } from './platform-product.controller';
import { writeChunks } from './write-chunks';

/**
 * The HTTP status of each refusal of the seller product routes (catalog design 4.2, 8.2): the
 * platform table plus the seller guards. A seller who may not sell is 403; a Market setting that
 * is off, or a type the seller may not sell, is 422. A product of another seller, a PLATFORM
 * product and an unknown id are one byte-identical 404.
 */
export const OWN_PRODUCT_STATUS: Readonly<Record<string, number>> = Object.freeze({
  ...PLATFORM_PRODUCT_STATUS,
  'seller.not-eligible': 403,
  // A seller that is not approved yet holds as many products as its Market allows (ADR-0071).
  'product.before-approval-limit': 409,
  'setting.product-creation-off': 422,
  'type.not-allowed': 422,
  'offer.sku-taken': 409,
  'claim-text.refused': 422,
  // The claim steps of a submit (design 4.2 row 1, 5.1a): T4, the requested set, the publish
  // re-ask of a revision that publishes at once (slice 11).
  'claim.tags-would-be-lost': 422,
  'claim.requested-tag-not-allowed': 422,
  'offer.handling-missing': 422,
  'tag.type-unknown': 422,
  'conflict.retry': 409,
  'claim.check-unavailable': 503,
  // The export of the list: a request over the row cap or the id cap (design 9.2c).
  'batch.too-large': 413,
});

function refusal(error: Refusal, response: Response, context?: CallContext): HttpException {
  return refusalWith(
    OWN_PRODUCT_STATUS,
    error,
    response,
    context,
    'catalog.own-product-unmapped-refusal',
  );
}

function productIdOf(raw: string, response: Response): string | HttpException {
  const parsed = parseId<'Product'>(raw);
  return parsed.ok ? parsed.value : refusal({ code: 'product.not-found' }, response);
}

const WHOLE_NUMBER = /^\d{1,6}$/;

/**
 * The query of the product list as the use case reads it: `limit` (keyset mode), `page` and
 * `pageSize` become numbers and `paused` a boolean; a value that is not of that shape becomes
 * one the use case refuses (-1 or the text itself), so the answer is a `validation.failed`.
 */
function productListQuery(
  query: Record<string, unknown>,
  numeric: readonly string[] = ['page', 'pageSize'],
): Record<string, unknown> {
  const out: Record<string, unknown> = pageQuery(query);
  for (const key of numeric) {
    const value = out[key];
    if (value !== undefined) {
      out[key] = typeof value === 'string' && WHOLE_NUMBER.test(value) ? Number(value) : -1;
    }
  }
  const paused = out['paused'];
  if (paused === 'true') out['paused'] = true;
  else if (paused === 'false') out['paused'] = false;
  return out;
}

/**
 * The query of the platform-product search as the use case takes it: `page` a number, `barcodes`
 * a list, and `notSelling` a boolean when it is `true` or `false` (any other text is left for the
 * use case to refuse).
 */
export function platformSearchQuery(query: Record<string, unknown>): Record<string, unknown> {
  const input = productListQuery(query, ['page']);
  const barcodes = input['barcodes'];
  if (typeof barcodes === 'string') {
    input['barcodes'] = barcodes.split(/[\s,;]+/).filter((line) => line !== '');
  }
  const notSelling = input['notSelling'];
  if (notSelling === 'true') input['notSelling'] = true;
  else if (notSelling === 'false') input['notSelling'] = false;
  return input;
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const PRODUCT_PARAM = { name: 'productId', description: 'The product. A UUID v7.' };

/**
 * Seller product authoring over HTTP (catalog design 4.2, 8.2; OFR-01): a seller creates a draft
 * product of their own, saves its working copy and submits it (a revision publishes at once or
 * waits for review, 4.3). Every route reads the seller session of the request's Market
 * (`@ReadsSession`), so it needs the CSRF token and the seller panel's origin; JSON only, with a
 * closed body. Thin adapters over one use case each (key `catalog.own-product.edit`).
 */
@ApiTags('catalog')
@RoutePopulation('seller')
@Controller('catalog/seller/products')
export class OwnProductController {
  readonly #logger = new Logger('OwnProductController');

  constructor(
    private readonly createProduct: OwnProductCreate,
    private readonly saveDraft: OwnProductSaveDraft,
    private readonly deleteProduct: OwnProductDelete,
    private readonly submitProduct: OwnProductSubmit,
    private readonly listProducts: OwnProductsList,
    private readonly exportProducts: OwnProductsExport,
    private readonly readProduct: OwnProductRead,
    private readonly productOptions: OwnProductOptionsUseCase,
    private readonly pickCategories: OwnCategoryPicker,
    private readonly setOwnBrand: OwnProductSetOwnBrand,
    private readonly addSizes: OwnProductAddSizes,
    private readonly searchPlatform: OwnPlatformProductSearch,
    private readonly revisionHistory: OwnProductRevisionHistory,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiExtraModels(OwnProductList, OwnProductPageList)
  @ApiOperation({
    summary: 'List the products of the seller',
    description:
      'Needs catalog.own-product.view. Only the seller’s own products of the Market are listed; ' +
      'discarded and withdrawn products are not. Two modes. Keyset mode (no list parameter): ' +
      'newest first, send `nextAfterId` of the previous page as `afterId`; `limit` is 1 to 50 ' +
      '(default 25); the answer is { items, nextAfterId }. List mode (any of view, q, status, ' +
      'categoryId, paused, typeCode, sort, direction, page, pageSize; send `page=1` for the first ' +
      'page): `view` is a tab, all (default), drafts (draft), live (published or matched, a ' +
      'paused product stays live), inactive (unpublished or retired) or in-review (has a pending ' +
      'revision; overlaps the others). `q` matches a part of the name (Market default locale) or ' +
      'of the product code. Filters: status, categoryId, paused (true or false), typeCode. ' +
      '`sort` is name, updated or created (default updated), `direction` asc or desc (default ' +
      'asc for name, desc otherwise). `pageSize` is 25, 50 or 100 (default 25); page numbers stop ' +
      'at row 1,000,000 (a later page is validation.failed on page). `counts` holds the five tab ' +
      'counts for the same search and filters. Sorting by name over more than 500 matches is ' +
      'refused with validation.failed (sort, too-broad). Do not mix afterId or limit with the ' +
      'list parameters. No price and no stock.',
  })
  @ApiQuery({
    name: 'afterId',
    required: false,
    description: 'Keyset mode: the last product id of the previous page.',
  })
  @ApiQuery({ name: 'limit', required: false, description: 'Keyset mode: 1 to 50, default 25.' })
  @ApiQuery({ name: 'view', required: false, enum: OWN_PRODUCT_VIEWS })
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'Up to 100 characters, no control characters.',
  })
  @ApiQuery({ name: 'status', required: false, enum: OWN_LISTED_STATUSES })
  @ApiQuery({ name: 'categoryId', required: false, description: 'A platform category id.' })
  @ApiQuery({ name: 'paused', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'typeCode', required: false, description: 'A product type code.' })
  @ApiQuery({ name: 'sort', required: false, enum: OWN_PRODUCT_SORTS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false, description: '1 or more, default 1.' })
  @ApiQuery({ name: 'pageSize', required: false, enum: OWN_PAGE_SIZES.map(String) })
  @ApiOkResponse({
    description: 'OwnProductList in keyset mode, OwnProductPageList in list mode.',
    schema: {
      oneOf: [{ $ref: getSchemaPath(OwnProductList) }, { $ref: getSchemaPath(OwnProductPageList) }],
    },
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<OwnProductList | OwnProductPageList> {
    const result = await this.listProducts.execute(context, productListQuery(query));
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as OwnProductList | OwnProductPageList)
      : refusal(result.error, response, context);
    return this.settle('catalog.own-products-list', context, outcome);
  }

  // Declared before `:productId`, so "export" is not read as a product id.
  @Get('export')
  @ReadsSession()
  @ApiOperation({
    summary: 'Export the seller’s products of the list as a file',
    description:
      'Needs catalog.own-product.view. Only the calling seller’s own products of the Market. ' +
      'The selector is the list’s: view, q, status, categoryId, paused, typeCode, sort, ' +
      'direction (page, pageSize, afterId and limit are refused). `productIds` is the ' +
      `comma-separated rows the seller selected (at most ${OWN_EXPORT_MAX_IDS}): exactly those ` +
      'products leave, in the order of `sort`; the tab, search and filters are then only ' +
      'validated, and an id that is not a listed product of the seller is product.not-found. ' +
      `Without it the selector picks the products, at most ${OWN_EXPORT_MAX_ROWS} (more is ` +
      'batch.too-large with details.max and details.total). `format` is csv (default) or xlsx, ' +
      'with the same columns and header row. `columns` is the comma-separated keys in the order ' +
      'shown; product, status and category are always there, first; absent: code, updated ' +
      'follow. The header row is in English. The file streams ' +
      'as an attachment, built like the admin export. CSV: a text cell that starts with = + - @ ' +
      'is written with a leading quote. XLSX: every cell is a string value, never a formula. ' +
      'Sorting by name over more than 500 matches is validation.failed (sort, too-broad).',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({
    name: 'columns',
    required: false,
    description: `Any of: ${OWN_EXPORT_COLUMNS.join(', ')}.`,
  })
  @ApiQuery({
    name: 'productIds',
    required: false,
    description: 'Comma-separated product ids of the selected rows.',
  })
  @ApiQuery({ name: 'view', required: false, enum: OWN_PRODUCT_VIEWS })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'status', required: false, enum: OWN_LISTED_STATUSES })
  @ApiQuery({ name: 'categoryId', required: false })
  @ApiQuery({ name: 'paused', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'typeCode', required: false })
  @ApiQuery({ name: 'sort', required: false, enum: OWN_PRODUCT_SORTS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiOkResponse({
    description:
      'text/csv; charset=utf-8 (products-<date>.csv) or ' +
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet (products-<date>.xlsx), as an attachment',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async download(
    @Call() context: CallContext,
    @Res() response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<void> {
    // `page` and `pageSize` stay as sent (text): the use case refuses them as unknown keys.
    const result = await this.exportProducts.execute(context, productListQuery(query, []));
    if (!result.ok) {
      const error = refusal(result.error, response, context);
      this.#logger.log({
        msg: 'catalog.own-products-export',
        outcome: (error.getResponse() as { code: string }).code,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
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
      // Backpressure, and a stop as soon as the client disconnects.
      await writeChunks(response, chunks);
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#logger.warn({
        msg: 'catalog.own-products-export',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
      return;
    }
    this.#logger.log({
      msg: 'catalog.own-products-export',
      outcome: 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  // Declared before `:productId`, so "options" is not read as a product id.
  @Get('options')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Options for the product form and list filters',
    description:
      "Needs catalog.own-product.edit. The Market's product types, Offer conditions and locales, " +
      'whether sellers may create products here, and the statuses shown on products and Offers. ' +
      "The type list is the Market's and is not yet narrowed by what the seller may sell.",
  })
  @ApiOkResponse({ type: OwnProductOptions })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async options(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnProductOptions> {
    const result = await this.productOptions.execute(context, {});
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as OwnProductOptions)
      : refusal(result.error, response, context);
    return this.settle('catalog.own-product-options', context, outcome);
  }

  // Declared before `:productId`, so "platform-search" is not read as a product id.
  @Get('platform-search')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Search the platform products the seller may sell',
    description:
      "Needs catalog.own-product.edit. Published PLATFORM products inside the categories of the seller's business activities only (notice no-activity when they allow none). `q` matches the name, product code, brand, category name or a barcode (GTIN); empty lists every product in scope. `barcodes` is a comma-separated list of up to 200 barcodes answered one line each in barcodeResults (found, already-selling, not-allowed, not-found, invalid). A product the seller already sells has alreadySelling=true; notSelling=true leaves such products out of the items and the total. 25 per page.",
  })
  @ApiQuery({ name: 'q', required: false, description: 'Up to 100 characters.' })
  @ApiQuery({ name: 'barcodes', required: false, description: 'Comma-separated, up to 200.' })
  @ApiQuery({ name: 'page', required: false, description: '1 to 200, default 1.' })
  @ApiQuery({
    name: 'notSelling',
    required: false,
    description: 'true leaves out (and does not count) products the seller already sells.',
  })
  @ApiOkResponse({ type: PlatformSearchPage })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async platformSearch(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<PlatformSearchPage> {
    const input = platformSearchQuery(query);
    const result = await this.searchPlatform.execute(context, input);
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as PlatformSearchPage)
      : refusal(result.error, response, context);
    return this.settle('catalog.own-platform-product-search', context, outcome);
  }

  // Declared before `:productId`, so "category-picker" is not read as a product id.
  @Get('category-picker')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Category choices for the seller product form',
    description:
      "Needs catalog.own-product.edit. Levels 3 and 4 only; children first and the level-3 node itself as General when it has children; hidden nodes are never offered to a seller. Only categories inside the seller's business activities are offered; when they allow none, choices is empty and notice is no-activity.",
  })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'catalog.categories-unavailable',
  })
  async categoryPicker(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CategoryPickerAnswer> {
    const result = await this.pickCategories.execute(context, {});
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as CategoryPickerAnswer)
      : refusal(
          {
            code:
              result.error.code === 'catalog.categories-unavailable'
                ? 'access.unavailable'
                : result.error.code,
          },
          response,
          context,
        );
    return this.settle('catalog.own-category-picker', context, outcome);
  }

  @Get(':productId/revision-history')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the revisions of one product of the seller, newest first',
    description:
      'Needs catalog.own-product.view. Each revision with who sent it (a member of the team by ' +
      'display name, Mondapac staff as `platform` with no name), when, its sensitive-change ' +
      'codes, whether it is the published or pending one, and its decision with who made it. ' +
      'Keyset paged: `before` is the `next` of the last page, `limit` 1 to 50 (default 20); ' +
      '`total` counts all. Another seller’s product, a PLATFORM product and an unknown id are ' +
      'one byte-identical product.not-found.',
  })
  @ApiParam(PRODUCT_PARAM)
  @ApiQuery({ name: 'before', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: ProductRevisionHistoryBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async history(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') rawProductId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<ProductRevisionHistoryBody> {
    const productId = productIdOf(rawProductId, response);
    let outcome: ProductRevisionHistoryBody | HttpException;
    if (productId instanceof HttpException) outcome = productId;
    else {
      const result = await this.revisionHistory.execute(context, { ...query, productId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as ProductRevisionHistoryBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.own-product-revision-history', context, outcome);
  }

  @Get(':productId')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read one product of the seller',
    description:
      'Needs catalog.own-product.view. The product with its variants, working copy, published ' +
      'revision and pending revision. Another seller’s product, a PLATFORM product and an ' +
      'unknown id are one byte-identical product.not-found.',
  })
  @ApiParam(PRODUCT_PARAM)
  @ApiOkResponse({ type: OwnProductView })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') rawProductId: string,
  ): Promise<OwnProductView> {
    const productId = productIdOf(rawProductId, response);
    let outcome: OwnProductView | HttpException;
    if (productId instanceof HttpException) outcome = productId;
    else {
      const result = await this.readProduct.execute(context, { productId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as OwnProductView)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.own-product-read', context, outcome);
  }

  @Post()
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Create a draft product of the seller',
    description:
      'Needs catalog.own-product.edit and a seller who may sell, or one that may prepare its store ' +
      'before approval (up to the Market’s number of products). The request names the type and ' +
      'the Offer form (sellerSku, conditionCode, description); the product is SELLER, owned by ' +
      'the session seller, in the Market default family, with a fresh product code, and the ' +
      "seller's draft Offer is made with it. The type must be one the seller may sell.",
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: OwnProductCreateRequest })
  @ApiCreatedResponse({ type: OwnProductCreated })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'offer.sku-taken, or product.before-approval-limit (details.max): a seller that is not ' +
      'approved yet holds as many products as its Market allows',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'product.type-not-offered, type.not-allowed or setting.product-creation-off',
  })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable, product.type-unknown or product.family-unavailable',
  })
  async create(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<OwnProductCreated> {
    const input = closedBody(request, body, [
      'typeCode',
      'sellerSku',
      'conditionCode',
      'description',
    ]);
    let outcome: OwnProductCreated | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.createProduct.execute(context, {
        typeCode: input.typeCode as string,
        sellerSku: input.sellerSku as string,
        conditionCode: input.conditionCode as string,
        description: input.description,
      });
      outcome = result.ok
        ? {
            productId: result.value.productId,
            productCode: result.value.productCode,
            variantIds: [...result.value.variantIds],
            offerId: result.value.offerId,
          }
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.own-product-create', context, outcome);
  }

  @Delete(':productId')
  @ReadsSession()
  @ApiOperation({
    summary: 'Delete an own product that was never submitted',
    description:
      'Needs catalog.own-product.edit and a seller that is approved or may prepare its store before ' +
      'approval. The product, its draft Offer and its photos leave; the product code is not used ' +
      'again and the SKU is free. A product that was ever submitted is product.not-a-draft. ' +
      'Another seller’s product, a PLATFORM product, a deleted one and an unknown id are one ' +
      'byte-identical product.not-found.',
  })
  @ApiParam(PRODUCT_PARAM)
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: OwnProductDeleted })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'product.not-a-draft or conflict.stale' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async remove(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
  ): Promise<OwnProductDeleted> {
    const result = await this.deleteProduct.execute(context, { productId });
    const outcome = result.ok ? result.value : refusal(result.error, response, context);
    return this.settle('catalog.own-product-delete', context, outcome);
  }

  @Put(':productId/draft')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Save the working copy of an own product (autosave included)',
    description:
      'Needs catalog.own-product.edit and a seller who may sell, or one that may prepare its store ' +
      'before approval. Replaces the draft. A text ' +
      'that holds a certification-like claim or a hidden character, or that cannot be ' +
      'checked, is not written: it keeps its last saved value and is listed in refusedFields. ' +
      'A product of another seller, a PLATFORM product and an unknown id are product.not-found. ' +
      'At most 60 saves a minute per account.',
  })
  @ApiParam(PRODUCT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: PlatformProductSaveDraftRequest })
  @ApiOkResponse({ type: PlatformProductDraftSaved })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description: 'validation.failed (details.fields) or working-copy.invalid-content',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale, product.not-editable, product.not-a-draft or variant.id-taken',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'variant.* refusals (variant.limit-reached has details.max)',
  })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async saveWorkingCopy(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') rawProductId: string,
    @Body() body: unknown,
  ): Promise<PlatformProductDraftSaved> {
    const productId = productIdOf(rawProductId, response);
    const input = closedBody(request, body, ['content', 'variantIds']);
    let outcome: PlatformProductDraftSaved | HttpException;
    if (productId instanceof HttpException) outcome = productId;
    else if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.saveDraft.execute(context, {
        productId,
        content: input.content,
        variantIds: input.variantIds as readonly (string | null)[],
      });
      outcome = result.ok
        ? {
            variantIds: [...result.value.variantIds],
            refusedFields: result.value.refusedFields.map((field) => ({ ...field })),
            variantNotices: result.value.variantNotices.map((notice) => ({ ...notice })),
          }
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.own-product-save-draft', context, outcome);
  }

  @Put(':productId/own-brand')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Mark an own product as carrying the seller's own brand",
    description:
      'Needs catalog.own-product.edit and a seller who may sell. The mark lets the seller ' +
      'propose a brand (POST catalog/seller/brands). It is a flag of the product, not part of ' +
      'a revision: it needs no review and changes nothing buyers see. Setting the value it ' +
      'already has changes nothing. A product of another seller, a PLATFORM product and an ' +
      'unknown id are product.not-found.',
  })
  @ApiParam(PRODUCT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: OwnProductOwnBrandRequest })
  @ApiOkResponse({ type: OwnProductOwnBrandSet })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale or product.not-editable',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async setProductOwnBrand(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') rawProductId: string,
    @Body() body: unknown,
  ): Promise<OwnProductOwnBrandSet> {
    const productId = productIdOf(rawProductId, response);
    const input = closedBody(request, body, ['ownBrand']);
    let outcome: OwnProductOwnBrandSet | HttpException;
    if (productId instanceof HttpException) outcome = productId;
    else if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.setOwnBrand.execute(context, {
        productId,
        ownBrand: input['ownBrand'],
      });
      outcome = result.ok
        ? { productId: result.value.productId, ownBrand: result.value.ownBrand }
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.own-product-set-own-brand', context, outcome);
  }

  @Post(':productId/submit')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Submit the working copy of an own product',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. Checks every text of the ' +
      'frozen content, freezes the revision and stores it. The revision publishes at once or ' +
      'waits for review (published in the answer). A claim in a text refuses the submit ' +
      '(claim-text.refused, details.fields); a draft that is not ready lists its issues ' +
      "(revision.not-ready, details.issues). Certification tags of the seller's Offer are asked " +
      'against the submitted revision: one that would be lost refuses (claim.tags-would-be-lost, ' +
      'details.tags); when the revision publishes at once, that ask settles the tags against it. ' +
      'An unanswered check refuses (claim.check-unavailable); a lost race is retried, then ' +
      'conflict.retry.',
  })
  @ApiParam(PRODUCT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: PlatformProductSubmitRequest })
  @ApiOkResponse({ type: PlatformProductSubmitted })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'product.not-found or working-copy.not-found',
  })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'conflict.stale, conflict.retry, revision.pending-exists, revision.base-changed, product.not-a-draft or another state refusal',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description:
      'claim-text.refused, revision.not-ready, type.not-allowed, claim.tags-would-be-lost or ' +
      'offer.handling-missing',
  })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description:
      'access.unavailable, claim.check-unavailable, revision.schema-unavailable or ' +
      'revision.type-unknown',
  })
  async submit(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') rawProductId: string,
    @Body() body: unknown,
  ): Promise<PlatformProductSubmitted> {
    const productId = productIdOf(rawProductId, response);
    const input = closedBody(request, body, ['replacePending']);
    let outcome: PlatformProductSubmitted | HttpException;
    if (productId instanceof HttpException) outcome = productId;
    else if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.submitProduct.execute(context, {
        productId,
        replacePending: input.replacePending as boolean,
      });
      outcome = result.ok
        ? {
            revisionId: result.value.revisionId,
            revisionNo: result.value.revisionNo,
            published: result.value.published,
          }
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.own-product-submit', context, outcome);
  }

  @Post(':productId/add-sizes')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Add sizes: turn an own Simple product into a Configurable one',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. Once and never back. Sets the ' +
      "axes and the option values of the product's one variant, which keeps its id, price and " +
      'stock, and changes the type; nothing is published, the next submit freezes a ' +
      'Configurable revision. A pending revision is set aside only with replacePending ' +
      '(revision.pending-exists otherwise); the working copy keeps its content. The type must ' +
      'be one the seller may sell (product-type.not-allowed). 20 an hour per account ' +
      '(request.throttled).',
  })
  @ApiParam(PRODUCT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AddSizesRequest })
  @ApiOkResponse({ type: AddSizesDone })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description:
      'validation.failed (details.fields). Body: path version, axes, optionValues, replacePending ' +
      'or offOfferCount with code range, type, format, too-many or unknown-field; the axes ' +
      '(path axes) and the option values (path optionValues) with the variants.axes-*, ' +
      'variants.option-* or variants.option-not-in-family issue codes',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf, seller.not-eligible or product-type.not-allowed',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'product.not-simple, revision.pending-exists, product.not-editable or conflict.stale',
  })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable, revision.schema-unavailable or product.family-invalid',
  })
  async addProductSizes(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') rawProductId: string,
    @Body() body: unknown,
  ): Promise<AddSizesDone> {
    const productId = productIdOf(rawProductId, response);
    const input = closedBody(request, body, ['version', 'axes', 'optionValues', 'replacePending']);
    let outcome: AddSizesDone | HttpException;
    if (productId instanceof HttpException) outcome = productId;
    else if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.addSizes.execute(context, { productId, body: input });
      outcome = result.ok ? { ...result.value } : refusal(result.error, response, context);
    }
    return this.settle('catalog.own-product-add-sizes', context, outcome);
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
