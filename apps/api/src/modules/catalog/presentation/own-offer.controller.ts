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
import { RequiresStepUp } from '../../../platform/authz';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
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
import { OwnOfferDelete } from '../application/use-cases/own-offer-delete.use-case';
import { OwnOfferSubmit } from '../application/use-cases/own-offer-submit.use-case';
import { OwnOfferSubmitPreview } from '../application/use-cases/own-offer-submit-preview.use-case';
import { OwnOfferSetHandling } from '../application/use-cases/own-offer-set-handling.use-case';
import { OwnOfferRecordAttestation } from '../application/use-cases/own-offer-record-attestation.use-case';
import { OwnOfferSetSellUnits } from '../application/use-cases/own-offer-set-sell-units.use-case';
import { OwnOfferEdit } from '../application/use-cases/own-offer-edit.use-case';
import { OwnOfferCreateOnPlatformProduct } from '../application/use-cases/own-offer-create-on-platform-product.use-case';
import { OwnOfferReadSellUnits } from '../application/use-cases/own-offer-read-sell-units.use-case';
import { OwnOfferRead } from '../application/use-cases/own-offer-read.use-case';
import {
  OWN_OFFER_EXPORT_COLUMNS,
  OWN_OFFER_EXPORT_MAX_IDS,
  OWN_OFFER_EXPORT_MAX_ROWS,
  OwnOffersExport,
} from '../application/use-cases/own-offers-export.use-case';
import { OwnOffersList } from '../application/use-cases/own-offers-list.use-case';
import { EXPORT_FORMATS } from '../../../platform/list-export';
import { writeChunks } from './write-chunks';
import { closedBody, optionalClosedBody, pageQuery, refusalWith } from './http-answers';
import { OwnOfferAddTag } from '../application/use-cases/own-offer-add-tag.use-case';
import { OwnOfferRemoveTag } from '../application/use-cases/own-offer-remove-tag.use-case';
import { OwnOfferRemoveSuspendedTag } from '../application/use-cases/own-offer-remove-suspended-tag.use-case';
import { OwnOfferWithdrawChange } from '../application/use-cases/own-offer-withdraw-change.use-case';
import { OfferChangeDecidedDto } from './offer-change.dto';
import { OwnOfferList, OwnOfferViewDto } from './own-reads.dto';
import {
  OwnOfferCreated,
  OwnOfferCreateRequest,
  OwnOfferEdited,
  OwnOfferEditRequest,
  OwnOfferAttestationRecorded,
  OwnOfferHandlingSet,
  OwnOfferRecordAttestationRequest,
  OwnOfferSetHandlingRequest,
  OwnOfferSellUnitsSet,
  OwnOfferSellUnitsView,
  OwnOfferSetSellUnitsRequest,
  OwnOfferSubmitPreviewed,
  OwnOfferSubmitRequest,
  OwnOfferSubmitted,
  OwnOfferAddTagRequest,
  OwnOfferSellWithoutBadgeRequest,
  OwnOfferTagAdded,
} from './own-offer.dto';
import { ApiErrorBody } from './platform-product.dto';

/**
 * The HTTP status of each refusal of the seller Offer routes (catalog design 4.4, 8.2; slice
 * 7a-3). A malformed request is 400; a product that is missing, not published, of another Market
 * or not PLATFORM is a byte-identical 404; a seller who may not sell is 403; a request the rules
 * refuse (a claim in a text, a type the seller may not sell, the Market's setting off) is 422; a
 * taken product or SKU is 409 (the answer never says which of the two held first when both do);
 * a spent budget is 429; a missing dependency is 503.
 */
export const OWN_OFFER_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'product.not-found': 404,
  'offer.not-found': 404,
  'batch.too-large': 413,
  'offer.not-editable': 409,
  'offer.not-submittable': 409,
  'offer.product-not-published': 409,
  'offer.handling-missing': 422,
  'offer.attestation-needs-sealed-original': 422,
  'offer.delete-via-product': 422,
  'conflict.stale': 409,
  'seller.not-eligible': 403,
  'offer.exists-for-product': 409,
  'offer.sku-taken': 409,
  'offer.none-selling': 422,
  'type.not-allowed': 422,
  'category.not-in-activity': 422,
  'setting.sell-from-catalogue-off': 422,
  'claim-text.refused': 422,
  'request.throttled': 429,
  'access.unavailable': 503,
  // Tags (catalog design 5.2, 5.3).
  'tag.exists': 409,
  'tag.not-found': 404,
  'tag.suspended': 409,
  'tag.not-removable': 409,
  'tag.not-suspended': 409,
  'tag.product-not-published': 409,
  'tag.type-unknown': 422,
  'claim.tag-not-allowed': 422,
  'claim.requested-tag-not-allowed': 422,
  'claim.check-unavailable': 503,
  'conflict.retry': 409,
  // Held changes of live Offers (slice 2c).
  'offer.change-pending': 409,
  'offer-change.not-found': 404,
  'offer-change.not-pending': 409,
});

const WHOLE_NUMBER = /^\d{1,6}$/;

/**
 * The query of the Offer list as the use case reads it: `limit` (keyset mode), `page` and
 * `pageSize` become numbers and `listed` a boolean; a value that is not of that shape becomes one
 * the use case refuses (-1 or the text itself), so the answer is a `validation.failed`.
 */
function offerListQuery(query: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = pageQuery(query);
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (value !== undefined) {
      out[key] = typeof value === 'string' && WHOLE_NUMBER.test(value) ? Number(value) : -1;
    }
  }
  const listed = out['listed'];
  if (listed === 'true') out['listed'] = true;
  else if (listed === 'false') out['listed'] = false;
  return out;
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

/**
 * The held part of an answer (slice 2c): `applied`, and the change id and reasons when held. The
 * reasons are already as a seller is told them (`sellerReviewReasonsOf`, Hassan S1 on PR #1358).
 */
function heldPart(value: {
  readonly applied: boolean;
  readonly pendingChangeId?: string;
  readonly reasons?: readonly string[];
}): { applied: boolean; pendingChangeId?: string; reasons?: string[] } {
  return value.applied
    ? { applied: true }
    : {
        applied: false,
        ...(value.pendingChangeId === undefined ? {} : { pendingChangeId: value.pendingChangeId }),
        reasons: [...(value.reasons ?? [])],
      };
}

/** An edit answer: the changed fields and the held part. */
function heldAnswer(value: {
  readonly changedFields: readonly string[];
  readonly applied: boolean;
  readonly pendingChangeId?: string;
  readonly reasons?: readonly string[];
}): { changedFields: string[]; applied: boolean; pendingChangeId?: string; reasons?: string[] } {
  return { changedFields: [...value.changedFields], ...heldPart(value) };
}

/**
 * Seller Offers over HTTP (catalog design 4.4, 8.2; OFR-02, OFR-03; slice 7a-3): a seller creates
 * a draft Offer on a published PLATFORM product. The route reads the seller session of the
 * request's Market (`@ReadsSession`), so it needs the CSRF token and the seller panel's origin;
 * JSON only, with a closed body. A thin adapter: the `CallContext` comes from `@Call()`, one use
 * case does the work through its gate (key `catalog.own-product.edit`), and the answer is mapped
 * to `{ statusCode, code, details? }`. The outcome code is logged with the correlation id; never
 * a body or a text.
 */
@ApiTags('catalog')
@RoutePopulation('seller')
@Controller('catalog/seller/offers')
export class OwnOfferController {
  readonly #logger = new Logger('OwnOfferController');

  constructor(
    private readonly createOffer: OwnOfferCreateOnPlatformProduct,
    private readonly editOffer: OwnOfferEdit,
    private readonly setOfferHandling: OwnOfferSetHandling,
    private readonly setSellUnits: OwnOfferSetSellUnits,
    private readonly recordOfferAttestation: OwnOfferRecordAttestation,
    private readonly submitOffer: OwnOfferSubmit,
    private readonly previewSubmit: OwnOfferSubmitPreview,
    private readonly deleteOffer: OwnOfferDelete,
    private readonly listOffers: OwnOffersList,
    private readonly exportOffers: OwnOffersExport,
    private readonly readOffer: OwnOfferRead,
    private readonly readSellUnits: OwnOfferReadSellUnits,
    private readonly addOfferTag: OwnOfferAddTag,
    private readonly removeOfferTag: OwnOfferRemoveTag,
    private readonly removeSuspendedOfferTag: OwnOfferRemoveSuspendedTag,
    private readonly withdrawOfferChange: OwnOfferWithdrawChange,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the Offers of the seller',
    description:
      'Needs catalog.own-product.view. Offers that are not deleted, newest first, keyset-paged: ' +
      'send `nextAfterId` of the previous page as `afterId`. `limit` is 1 to 50 (default 25). ' +
      'Each row carries the code, type and published name of its product.',
  })
  @ApiQuery({
    name: 'afterId',
    required: false,
    description: 'The last Offer id of the previous page.',
  })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 50, default 25.' })
  @ApiQuery({
    name: 'page',
    required: false,
    description:
      'List mode (any of view, q, status, listed, sort, direction, page, pageSize, paging selects ' +
      'it; send `page=1` for the first page): one numbered page with row `actions`. `afterId` and ' +
      '`limit` are then refused. Rows stop at 1,000,000 in both paging modes: a page whose first ' +
      'row is past it is refused (validation.failed, page).',
  })
  @ApiQuery({ name: 'pageSize', required: false, enum: ['25', '50', '100'] })
  @ApiQuery({
    name: 'view',
    required: false,
    enum: ['all', 'drafts', 'in-review', 'changes-needed', 'live'],
  })
  @ApiQuery({
    name: 'q',
    required: false,
    description:
      'Contained text, up to 100 characters, no control characters, trimmed (empty means no ' +
      'search), case-insensitive: the seller SKU, the product code, or the product published ' +
      'name in the Market default locale. Only the seller own Offers are searched.',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['draft', 'pending-first-publish', 'changes-needed', 'published'],
  })
  @ApiQuery({ name: 'listed', required: false, enum: ['true', 'false'], description: 'On sale.' })
  @ApiQuery({
    name: 'sort',
    required: false,
    enum: ['created', 'sku', 'status'],
    description:
      'Default `created` (newest first); `sku` defaults to A to Z. Ties break on the Offer id ' +
      'in the same direction.',
  })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({
    name: 'paging',
    required: false,
    enum: ['pages', 'prev-next'],
    description:
      'The panel sends the Market List paging setting here (the API does not read it): `pages` ' +
      'answers the total, `prev-next` reads one extra row and answers no total. `hasNext` is ' +
      'answered in both modes. Default `pages`.',
  })
  @ApiQuery({
    name: 'offerIds',
    required: false,
    description:
      'List mode: only these Offers, comma-separated ids, at most 100 (batch.too-large past ' +
      'it), no duplicates. The other filters still apply; an id that is not one of the seller ' +
      'listed Offers is simply absent.',
  })
  @ApiQuery({
    name: 'productIds',
    required: false,
    description:
      'List mode: only the Offers on these products, by the same rules as `offerIds`. A product ' +
      'the seller has no listed Offer on is simply absent.',
  })
  @ApiOkResponse({ type: OwnOfferList })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<OwnOfferList> {
    const result = await this.listOffers.execute(context, offerListQuery(query));
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as OwnOfferList)
      : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    return this.settleRead('catalog.own-offers-list', context, outcome);
  }

  // Declared before `:offerId`, so "export" is not read as an Offer id.
  @Get('export')
  @ReadsSession()
  @ApiOperation({
    summary: 'Export the seller’s Offers of the list as a file',
    description:
      'Needs catalog.own-product.view. Only the calling seller’s own Offers of the Market. ' +
      'The selector is the list’s: view, q, status, listed, sort, direction (page, pageSize, ' +
      'paging, afterId and limit are refused). `offerIds` is the comma-separated rows the ' +
      `seller selected (at most ${OWN_OFFER_EXPORT_MAX_IDS}): exactly those Offers leave, in the ` +
      'order of `sort`; an id that is not a listed Offer of the seller is offer.not-found. ' +
      `Without it the selector picks the Offers, at most ${OWN_OFFER_EXPORT_MAX_ROWS} (more is ` +
      '413 batch.too-large with details.max and details.total). `format` is csv (default) or ' +
      'xlsx, with the same columns and header row. `columns` is the comma-separated keys in the ' +
      'order shown; sku, product and status are always there, first; absent: code, listed ' +
      'follow. The header row is in English. The file streams as an attachment, built by the ' +
      'shared export. CSV: a text cell that starts with = + - @ is written with a leading ' +
      'quote. XLSX: every cell is a string value, never a formula.',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({
    name: 'columns',
    required: false,
    description: `Any of: ${OWN_OFFER_EXPORT_COLUMNS.join(', ')}.`,
  })
  @ApiQuery({
    name: 'offerIds',
    required: false,
    description: 'Comma-separated Offer ids of the selected rows.',
  })
  @ApiQuery({
    name: 'view',
    required: false,
    enum: ['all', 'drafts', 'in-review', 'changes-needed', 'live'],
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['draft', 'pending-first-publish', 'changes-needed', 'published'],
  })
  @ApiQuery({ name: 'listed', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'sort', required: false, enum: ['created', 'sku', 'status'] })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiOkResponse({
    description:
      'text/csv; charset=utf-8 (offers-<date>.csv) or ' +
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet (offers-<date>.xlsx), as an attachment',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async download(
    @Call() context: CallContext,
    @Res() response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<void> {
    // `page`, `pageSize` and `paging` stay as sent (text): the use case refuses them as unknown.
    const input: Record<string, unknown> = { ...query };
    if (input['listed'] === 'true') input['listed'] = true;
    else if (input['listed'] === 'false') input['listed'] = false;
    const result = await this.exportOffers.execute(context, input);
    if (!result.ok) {
      const error = refusalWith(OWN_OFFER_STATUS, result.error, response, context);
      this.#logger.log({
        msg: 'catalog.own-offers-export',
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
        msg: 'catalog.own-offers-export',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
      return;
    }
    this.#logger.log({
      msg: 'catalog.own-offers-export',
      outcome: 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  @Get(':offerId')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read one Offer of the seller',
    description:
      'Needs catalog.own-product.view. An Offer of another seller, a deleted one and an unknown ' +
      'id are one byte-identical offer.not-found.',
  })
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiOkResponse({ type: OwnOfferViewDto })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
  ): Promise<OwnOfferViewDto> {
    const parsed = parseId<'Offer'>(offerId);
    // A malformed id answers as an unknown Offer, byte-identical to a missing one.
    const result = parsed.ok
      ? await this.readOffer.execute(context, { offerId: parsed.value })
      : null;
    const outcome =
      result === null
        ? refusalWith(OWN_OFFER_STATUS, { code: 'offer.not-found' }, response, context)
        : result.ok
          ? (JSON.parse(JSON.stringify(result.value)) as OwnOfferViewDto)
          : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    return this.settleRead('catalog.own-offer-read', context, outcome);
  }

  @Get(':offerId/sell-units')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read the SKU and the selling switch of the sell units of an own Offer',
    description:
      "Needs catalog.own-product.view. The non-retired variants of the Offer's product ordered by " +
      'variant number, each with its code, published label (Market default locale, else null), ' +
      "the selling switch and the seller's variant SKU. Also the product scope and the Offer SKU, " +
      'so a panel can show the fallback SKU. An Offer of another seller, a deleted one and an ' +
      'unknown id are one byte-identical offer.not-found.',
  })
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiOkResponse({ type: OwnOfferSellUnitsView })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async readUnits(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
  ): Promise<OwnOfferSellUnitsView> {
    const parsed = parseId<'Offer'>(offerId);
    // A malformed id answers as an unknown Offer, byte-identical to a missing one.
    const result = parsed.ok
      ? await this.readSellUnits.execute(context, { offerId: parsed.value })
      : null;
    const outcome =
      result === null
        ? refusalWith(OWN_OFFER_STATUS, { code: 'offer.not-found' }, response, context)
        : result.ok
          ? (JSON.parse(JSON.stringify(result.value)) as OwnOfferSellUnitsView)
          : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    return this.settleRead('catalog.own-offer-read-sell-units', context, outcome);
  }

  private settleRead<T extends object>(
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

  @Post()
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Create a draft Offer on a PLATFORM product',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. The seller comes from the ' +
      'session. A text that holds a certification-like claim or a hidden character, or that ' +
      'cannot be checked, refuses the whole create (claim-text.refused, details.fields). Shares ' +
      'the save budget of draft saves: 60 a minute and 1,000 a day per account.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: OwnOfferCreateRequest })
  @ApiCreatedResponse({ type: OwnOfferCreated })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'offer.exists-for-product or offer.sku-taken',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description:
      'claim-text.refused, type.not-allowed, category.not-in-activity (no category of the product ' +
      "is inside the seller's business activities) or setting.sell-from-catalogue-off",
  })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async create(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<OwnOfferCreated> {
    const input = closedBody(request, body, [
      'productId',
      'sellerSku',
      'conditionCode',
      'description',
    ]);
    let outcome: OwnOfferCreated | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.createOffer.execute(context, {
        productId: input.productId as string,
        sellerSku: input.sellerSku as string,
        conditionCode: input.conditionCode as string,
        description: input.description,
      });
      outcome = result.ok
        ? { offerId: result.value.offerId }
        : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    }
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg: 'catalog.own-offer-create',
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  @Put(':offerId')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Edit the content of an own Offer',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. The whole content form: SKU, ' +
      'condition and description. An Offer of another seller, a deleted one or an unknown id is ' +
      'a byte-identical offer.not-found. A changed text that holds a certification-like claim or ' +
      'a hidden character, or that cannot be checked, refuses the whole edit ' +
      '(claim-text.refused, details.fields). An Offer waiting for review or needing changes ' +
      'returns to draft; a published Offer stays published. ' +
      'Live Offer (slice 2c): the Market review policy may hold the description for an admin; the ' +
      'answer is then applied: false with pendingChangeId and reasons, and the rest of the ' +
      'request applies. With a held change open, a description change is offer.change-pending ' +
      'unless replacePending is true (the held change is set aside). ' +
      'Every tag of the ' +
      'Offer is asked of certification again: one no longer allowed is suspended and the Offer ' +
      'goes off sale; an unanswered check refuses the edit (claim.check-unavailable). A lost ' +
      'race is retried, then conflict.retry. Shares the save budget of draft saves: 60 a minute ' +
      'and 1,000 a day per account.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiBody({ type: OwnOfferEditRequest })
  @ApiOkResponse({ type: OwnOfferEdited })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'offer.sku-taken, offer.not-editable, offer.change-pending or conflict.retry',
  })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: 'claim-text.refused' })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async edit(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
    @Body() body: unknown,
  ): Promise<OwnOfferEdited> {
    const input = closedBody(
      request,
      body,
      ['sellerSku', 'conditionCode', 'description'],
      ['replacePending'],
    );
    let outcome: OwnOfferEdited | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.editOffer.execute(context, {
        offerId,
        sellerSku: input.sellerSku as string,
        conditionCode: input.conditionCode as string,
        description: input.description,
        ...(Object.hasOwn(input, 'replacePending') ? { replacePending: input.replacePending } : {}),
      });
      outcome = result.ok
        ? heldAnswer(result.value)
        : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    }
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg: 'catalog.own-offer-edit',
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
  @Put(':offerId/sell-units')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Set the SKU and the selling switch of the sell units of an own Offer',
    description:
      'Needs catalog.own-product.edit. Per sell unit (variant): an optional variant SKU and a ' +
      'reversible `selling` switch. selling=false takes the unit off sale in the cart, search and ' +
      'the product page without retiring the variant; true puts it back. At least one unit must ' +
      'keep selling (offer.none-selling). A SKU already used by the seller, in another unit or an ' +
      'open Offer, is offer.sku-taken. Only changed units are stored. An Offer of another seller, a ' +
      'deleted one and an unknown id are one byte-identical offer.not-found. Shares the save budget ' +
      'of draft saves and Offer edits: 60 a minute and 1,000 a day per account.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiBody({ type: OwnOfferSetSellUnitsRequest })
  @ApiOkResponse({ type: OwnOfferSellUnitsSet })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'offer.sku-taken' })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: 'offer.none-selling' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async setUnits(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
    @Body() body: unknown,
  ): Promise<OwnOfferSellUnitsSet> {
    const input = closedBody(request, body, ['units']);
    let outcome: OwnOfferSellUnitsSet | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.setSellUnits.execute(context, {
        offerId,
        units: input.units as never,
      });
      outcome = result.ok
        ? { changedVariantIds: [...result.value.changedVariantIds] }
        : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    }
    this.#logger.log({
      msg: 'catalog.own-offer-set-sell-units',
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  @Put(':offerId/handling')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Record how the goods of an own Offer are handled',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. Body: handling, one of ' +
      'SEALED_ORIGINAL, REPACKED, PREPARED, FRESH. An Offer of another seller, a deleted one or ' +
      'an unknown id is a byte-identical offer.not-found. An Offer waiting for review or ' +
      'needing changes returns to draft; a published Offer stays published. ' +
      'Live Offer (slice 2c): the Market review policy may hold the handling for an admin; the ' +
      'answer is then applied: false with pendingChangeId and reasons, and the rest of the ' +
      'request applies. With a held change open, a handling change is offer.change-pending ' +
      'unless replacePending is true (the held change is set aside). ' +
      'A change away from ' +
      'SEALED_ORIGINAL withdraws a recorded attestation in the same change (changedFields ' +
      'handling and attestation); returning to SEALED_ORIGINAL needs a new attestation. Every ' +
      'tag is asked again against the new handling: one no longer allowed is suspended and the ' +
      'Offer goes off sale; an unanswered check refuses (claim.check-unavailable). Shares the save budget ' +
      'of draft saves: 60 a minute and 1,000 a day per account.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiBody({ type: OwnOfferSetHandlingRequest })
  @ApiOkResponse({ type: OwnOfferHandlingSet })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'offer.not-editable, offer.change-pending, conflict.stale or conflict.retry',
  })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async setHandling(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
    @Body() body: unknown,
  ): Promise<OwnOfferHandlingSet> {
    const input = closedBody(request, body, ['handling'], ['replacePending']);
    let outcome: OwnOfferHandlingSet | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.setOfferHandling.execute(context, {
        offerId,
        handling: input.handling,
        ...(Object.hasOwn(input, 'replacePending') ? { replacePending: input.replacePending } : {}),
      });
      outcome = result.ok
        ? heldAnswer(result.value)
        : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    }
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg: 'catalog.own-offer-set-handling',
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  @Put(':offerId/attestation')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Record or withdraw the seller attestation of an own Offer',
    description:
      'Needs catalog.own-product.edit and a seller who may sell; refused in an acting-as ' +
      'session. Body: attested (true records, false withdraws). The attestation states that the ' +
      'stock is genuine, sealed and unaltered; a manufacturer-certified badge needs it and the ' +
      'handling SEALED_ORIGINAL. Recording needs that handling ' +
      '(offer.attestation-needs-sealed-original). Who and when are taken from the session and ' +
      'the clock; recording again keeps the first record. An Offer of another seller, a deleted ' +
      'one or an unknown id is a byte-identical offer.not-found. An Offer waiting for review or ' +
      'needing changes returns to draft; a published Offer stays published. Every tag is asked ' +
      'again: one no longer allowed is suspended and the Offer goes off sale, one allowed again ' +
      'is restored; an unanswered check refuses (claim.check-unavailable). Shares the save ' +
      'budget of draft saves: 60 a minute and 1,000 a day per account.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiBody({ type: OwnOfferRecordAttestationRequest })
  @ApiOkResponse({ type: OwnOfferAttestationRecorded })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied (also an acting-as session), request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'offer.not-editable, conflict.stale or conflict.retry',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'offer.attestation-needs-sealed-original',
  })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim.check-unavailable',
  })
  async recordAttestation(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
    @Body() body: unknown,
  ): Promise<OwnOfferAttestationRecorded> {
    const input = closedBody(request, body, ['attested']);
    let outcome: OwnOfferAttestationRecorded | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.recordOfferAttestation.execute(context, {
        offerId,
        attested: input.attested,
      });
      outcome = result.ok
        ? {
            changedFields: [...result.value.changedFields],
            attestationRecordedAt: result.value.attestationRecordedAt,
          }
        : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    }
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg: 'catalog.own-offer-record-attestation',
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  @Post(':offerId/submit')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Submit a draft Offer for publication',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. The body is optional: ' +
      '`requestedTags` names certification types to tag at the submit. The Offer must be ' +
      "the seller's own draft with its handling recorded, on a published product of a type the " +
      'seller may sell; every description text is claim-checked again and every tag is asked ' +
      'of certification again (a kept tag no longer allowed is suspended; a requested type not ' +
      'allowed refuses the whole submit). Where the Market asks for approval the Offer waits for ' +
      'review (published: false); otherwise it is published at once.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiBody({ type: OwnOfferSubmitRequest, required: false })
  @ApiOkResponse({ type: OwnOfferSubmitted })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'offer.not-submittable, offer.product-not-published, conflict.stale or conflict.retry',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description:
      'offer.handling-missing, type.not-allowed, claim-text.refused, tag.type-unknown or ' +
      'claim.requested-tag-not-allowed (details.tags: typeCode and reason per type)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'A body that is not JSON' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim.check-unavailable',
  })
  async submit(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
    @Body() body: unknown,
  ): Promise<OwnOfferSubmitted> {
    const input = optionalClosedBody(request, body, ['requestedTags']);
    let outcome: OwnOfferSubmitted | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.submitOffer.execute(context, {
        offerId,
        ...(Object.hasOwn(input, 'requestedTags') ? { requestedTags: input.requestedTags } : {}),
      });
      outcome = result.ok
        ? { published: result.value.published }
        : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    }
    return this.settleRead('catalog.own-offer-submit', context, outcome);
  }

  @Post(':offerId/submit-preview')
  @HttpCode(200)
  @ReadsSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Preview whether submitting a draft Offer publishes it at once',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. The same body and guards as ' +
      'submit, then the same review rules as a dry run: nothing is written (no referral, audit, ' +
      'event, sample or post-publication row) except the preview counters, 10 a minute and 200 ' +
      'a day per seller. outcome `publish` or `review`; reasons only `certificate-badge`, ' +
      '`handling`, `contact-text` or the one `held-for-review` for every other reason. Not a ' +
      'promise: submit decides again. A settings or fact read that fails is access.unavailable, ' +
      'never a guess. The claim-text control and badge checks are not repeated (submit runs ' +
      'them), and no price is measured (pricing holds a first price when it is written).',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiBody({ type: OwnOfferSubmitRequest, required: false })
  @ApiOkResponse({ type: OwnOfferSubmitPreviewed })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'offer.not-submittable or offer.product-not-published',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'offer.handling-missing, type.not-allowed or tag.type-unknown',
  })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'A body that is not JSON' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable (we could not check now) or claim.check-unavailable',
  })
  async submitPreview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
    @Body() body: unknown,
  ): Promise<OwnOfferSubmitPreviewed> {
    const input = optionalClosedBody(request, body, ['requestedTags']);
    let outcome: OwnOfferSubmitPreviewed | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.previewSubmit.execute(context, {
        offerId,
        ...(Object.hasOwn(input, 'requestedTags') ? { requestedTags: input.requestedTags } : {}),
      });
      outcome = result.ok
        ? { outcome: result.value.outcome, reasons: [...result.value.reasons] }
        : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    }
    return this.settleRead('catalog.own-offer-submit-preview', context, outcome);
  }

  @Post(':offerId/pending-change/withdraw')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Withdraw the held change of an own live Offer',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. No body. The change the review ' +
      'policy held (slice 2c) becomes withdrawn; the live Offer stays as it is. An Offer of ' +
      'another seller, an unknown one and an Offer with no open change are one byte-identical ' +
      'offer-change.not-found.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiOkResponse({ type: OfferChangeDecidedDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer-change.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'offer-change.not-pending or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'A body that is not JSON' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async withdrawChange(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
    @Body() body: unknown,
  ): Promise<OfferChangeDecidedDto> {
    const input = optionalClosedBody(request, body, []);
    let outcome: OfferChangeDecidedDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.withdrawOfferChange.execute(context, { offerId });
      outcome = result.ok
        ? { ...result.value }
        : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    }
    return this.settleRead('catalog.own-offer-withdraw-change', context, outcome);
  }

  @Post(':offerId/tags')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Add a certification tag to an own Offer',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. Body: typeCode only. ' +
      'Certification decides (evaluateClaims) for every variant of the published product; the ' +
      'tag is written active only when every variant is allowed on one certificate. A refusal ' +
      'names the type and the reason code (claim.tag-not-allowed, details.tags); an unanswered ' +
      'check refuses (claim.check-unavailable). A product never published takes its tags as ' +
      'requestedTags at its first submit (tag.product-not-published). ' +
      'Live Offer (slice 2c): the Market review policy may hold the badge for an admin; the ' +
      'answer is then applied: false with pendingChangeId and reasons, and the rest of the ' +
      'request applies (status held, basis null, no tag written). With a held change open, a badge change is offer.change-pending ' +
      'unless replacePending is true (the held change is set aside). ' +
      'Shares the save budget.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiBody({ type: OwnOfferAddTagRequest })
  @ApiCreatedResponse({ type: OwnOfferTagAdded })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'tag.exists, tag.product-not-published, offer.change-pending or conflict.retry',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description:
      'offer.handling-missing, tag.type-unknown or claim.tag-not-allowed (details.tags: ' +
      'typeCode and reason)',
  })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim.check-unavailable',
  })
  async addTag(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
    @Body() body: unknown,
  ): Promise<OwnOfferTagAdded> {
    const input = closedBody(request, body, ['typeCode'], ['replacePending']);
    let outcome: OwnOfferTagAdded | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.addOfferTag.execute(context, {
        offerId,
        typeCode: input.typeCode,
        ...(Object.hasOwn(input, 'replacePending') ? { replacePending: input.replacePending } : {}),
      });
      outcome = result.ok
        ? {
            typeCode: result.value.typeCode,
            status: result.value.status,
            basis: result.value.basis,
            ...heldPart(result.value),
          }
        : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    }
    return this.settleRead('catalog.own-offer-add-tag', context, outcome);
  }

  @Delete(':offerId/tags/:typeCode')
  @HttpCode(204)
  @ReadsSession()
  @ApiOperation({
    summary: 'Remove an active certification tag from an own Offer',
    description:
      'Needs catalog.own-product.edit and a seller who may sell. Removing asks nothing. A ' +
      'suspended tag is tag.suspended: it is removed only with the "sell without this badge" ' +
      'confirmation. A pending-publish tag is left out at the next submit instead.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiParam({ name: 'typeCode' })
  @ApiNoContentResponse({ description: 'Removed.' })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found or tag.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'tag.suspended, tag.not-removable or conflict.stale',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async removeTag(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
    @Param('typeCode') typeCode: string,
  ): Promise<void> {
    const result = await this.removeOfferTag.execute(context, { offerId, typeCode });
    const outcome = result.ok ? {} : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    this.settleRead('catalog.own-offer-remove-tag', context, outcome);
  }

  @Post(':offerId/tags/:typeCode/sell-without-badge')
  @HttpCode(204)
  @ReadsSession()
  @ApiOperation({
    summary: 'Sell an Offer without a suspended certification badge',
    description:
      'Needs catalog.own-product.edit and a seller who may sell; refused in a Login as Seller ' +
      'session. Body: confirmSellWithoutBadge, which must be true. Removes the suspended tag of ' +
      'that type (who and when recorded); the Offer is listed again without the badge once no ' +
      'other tag is suspended. Asks nothing. A tag that is not suspended is tag.not-suspended; ' +
      'adding the type again later is a new tag, checked by certification.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiParam({ name: 'typeCode' })
  @ApiBody({ type: OwnOfferSellWithoutBadgeRequest })
  @ApiNoContentResponse({ description: 'Removed; the Offer sells without the badge.' })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'access.denied (also in a Login as Seller session), request.csrf or seller.not-eligible',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found or tag.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'tag.not-suspended or conflict.stale' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async sellWithoutBadge(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
    @Param('typeCode') typeCode: string,
    @Body() body: unknown,
  ): Promise<void> {
    const input = closedBody(request, body, ['confirmSellWithoutBadge']);
    let outcome: Record<string, never> | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.removeSuspendedOfferTag.execute(context, {
        offerId,
        typeCode,
        confirmSellWithoutBadge: input.confirmSellWithoutBadge,
      });
      outcome = result.ok ? {} : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    }
    this.settleRead('catalog.own-offer-remove-suspended-tag', context, outcome);
  }

  @Delete(':offerId')
  @RequiresStepUp('catalog.offer.delete')
  @HttpCode(204)
  @ReadsSession()
  @ApiOperation({
    summary: 'Delete an own Offer on a PLATFORM product',
    description:
      'Needs catalog.own-product.edit. The Offer becomes deleted and stops being listed; the ' +
      'row stays. An Offer of another seller, a deleted one or an unknown id is a ' +
      "byte-identical offer.not-found. An Offer on the seller's own product is refused " +
      '(offer.delete-via-product): there the product is withdrawn.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'offer.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'conflict.stale' })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: 'offer.delete-via-product' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async remove(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('offerId') offerId: string,
  ): Promise<void> {
    const result = await this.deleteOffer.execute(context, { offerId });
    const outcome = result.ok ? {} : refusalWith(OWN_OFFER_STATUS, result.error, response, context);
    this.settleRead('catalog.own-offer-delete', context, outcome);
  }
}
