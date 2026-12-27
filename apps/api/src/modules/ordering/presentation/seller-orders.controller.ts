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
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiResponse,
  ApiServiceUnavailableResponse,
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
import { SellerConfirmPickup } from '../application/use-cases/seller-confirm-pickup.use-case';
import { SellerDeliverOrder } from '../application/use-cases/seller-deliver-order.use-case';
import { SellerExportOrders } from '../application/use-cases/seller-export-orders.use-case';
import { SellerListOrders } from '../application/use-cases/seller-list-orders.use-case';
import { SellerAcceptOrder } from '../application/use-cases/seller-accept-order.use-case';
import { SellerMarkOrderReady } from '../application/use-cases/seller-mark-order-ready.use-case';
import { SellerMarkUnavailable } from '../application/use-cases/seller-mark-unavailable.use-case';
import { SellerRejectOrder } from '../application/use-cases/seller-reject-order.use-case';
import { SellerViewOrderInvoices } from '../application/use-cases/seller-view-order-invoices.use-case';
import { SellerViewOrderDocument } from '../application/use-cases/seller-view-order-document.use-case';
import { SellerViewOrderDocuments } from '../application/use-cases/seller-view-order-documents.use-case';
import { SellerViewWaitingOrders } from '../application/use-cases/seller-view-waiting-orders.use-case';
import { SellerViewOrder } from '../application/use-cases/seller-view-order.use-case';
import { SellerAddOrderNote } from '../application/use-cases/seller-add-order-note.use-case';
import { SellerListOrderNotes } from '../application/use-cases/seller-list-order-notes.use-case';
import { SellerViewOrderActivity } from '../application/use-cases/seller-view-order-activity.use-case';
import { OrderActivityBody, orderActivityBody } from './order-activity.dto';
import {
  SELLER_NOTE_BODY_KEYS,
  SellerNoteBody,
  SellerNoteListBody,
  SellerNoteRequestBody,
  sellerNoteBody,
} from './seller-order-notes.dto';
import { InvoicesBody, invoicesBody } from './invoices.dto';
import { OrderDocumentBody, OrderDocumentsBody, orderDocumentBody } from './documents.dto';
import { sendOrdersExport } from './export-response';
import { closedBody, refusal } from './http-answers';
import {
  PartCancelBody,
  REJECT_BODY_KEYS,
  RefundBody,
  RejectRequestBody,
  UNAVAILABLE_BODY_KEYS,
  UnavailableRequestBody,
  partCancelBody,
  refundBody,
} from './refunds.dto';
import {
  PickupConfirmRequest,
  SellerOrderPageBody,
  SellerOrderShipBody,
  SellerWaitingOrdersBody,
  sellerOrderPageBody,
  sellerOrderShipBody,
  sellerWaitingOrdersBody,
} from './orders.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

const parseLimit = (value: unknown): number | undefined =>
  value === undefined
    ? undefined
    : typeof value === 'string' && /^[0-9]{1,6}$/.test(value)
      ? Number(value)
      : -1;

/**
 * The shop's paid orders over HTTP (SHP-01): the list, one order, the ready signal and the
 * delivery. The seller comes from the session, never from
 * the request; an order of another shop answers exactly as an unknown id. Every answer is
 * `Cache-Control: no-store`.
 */
@ApiTags('ordering')
@RoutePopulation('seller')
@ReadsSession()
@Controller('ordering/seller/orders')
export class SellerOrdersController {
  readonly #logger = new Logger('SellerOrdersController');

  constructor(
    private readonly list: SellerListOrders,
    private readonly exportOrders: SellerExportOrders,
    private readonly view: SellerViewOrder,
    private readonly markReady: SellerMarkOrderReady,
    private readonly confirmPickup: SellerConfirmPickup,
    private readonly deliver: SellerDeliverOrder,
    private readonly documentOf: SellerViewOrderDocument,
    private readonly invoicesOf: SellerViewOrderInvoices,
    private readonly documentsOf: SellerViewOrderDocuments,
    private readonly markUnavailable: SellerMarkUnavailable,
    private readonly notesOf: SellerListOrderNotes,
    private readonly addNote: SellerAddOrderNote,
    private readonly activityOf: SellerViewOrderActivity,
    private readonly accept: SellerAcceptOrder,
    private readonly reject: SellerRejectOrder,
    private readonly waitingOrders: SellerViewWaitingOrders,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The shop's paid orders, newest payment first",
    description: 'Needs ordering.seller-order.view. Only orders the customer has paid appear.',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: [
      'awaiting-acceptance',
      'preparing',
      'ready',
      'closed',
      'to-ship',
      'shipped',
      'delivered',
    ],
    description:
      'A fulfilment step or an accept-flow stage. awaiting-acceptance, preparing and ready are ' +
      'the parts of to-ship (waiting for an answer, accepted and not ready, ready and not handed ' +
      'over); closed is the cancelled orders (rejected, expired or cancelled).',
  })
  @ApiQuery({ name: 'cursor', required: false, description: 'The `nextCursor` of the last page.' })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({
    name: 'page',
    required: false,
    description: 'Page number from 1: answers an offset page with its total (page mode).',
  })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25. Needs page.' })
  @ApiQuery({ name: 'sort', required: false, enum: ['paid', 'total'], description: 'Needs page.' })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({
    name: 'paging',
    required: false,
    enum: ['pages', 'prev-next'],
    description:
      'The Market’s List paging setting, only with `page` (else 422 `needs-page`): `pages` answers ' +
      'the total, `prev-next` answers `hasNext` and no total. Default `pages`. Both stop at row ' +
      '1,000,000 (`too-deep`); `hasNext` is false on the last reachable page.',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    description:
      'A seller order id or an order id, exact, or an order reference (`MP-7K3D-9QXA`, a seller part `-2` optional; case, spaces, dashes and the `MP` prefix do not matter); any other text is 422 `format` on `q`.',
  })
  @ApiQuery({ name: 'from', required: false, description: 'ISO instant: paid at or after it.' })
  @ApiQuery({ name: 'to', required: false, description: 'ISO instant: paid before it.' })
  @ApiOkResponse({ type: SellerOrderPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async orders(
    @Call() context: CallContext,
    @Query('status') status: unknown,
    @Query('cursor') cursor: unknown,
    @Query('limit') limit: unknown,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, {
      status,
      cursor,
      limit: parseLimit(limit),
      page: parseLimit(query['page']),
      pageSize: parseLimit(query['pageSize']),
      sort: query['sort'],
      direction: query['direction'],
      paging: query['paging'],
      q: query['q'],
      from: query['from'],
      to: query['to'],
    });
    this.log(
      'ordering.seller-list-orders-route',
      context,
      result.ok ? 'listed' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerOrderPageBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    summary: "The shop's paid orders as a CSV or XLSX file",
    description:
      'Needs ordering.seller-order.view. The seller orders the list shows for the same filter ' +
      '(status = fulfilment step, from, to), newest payment first, at most 10,000: more is 413 ' +
      'batch.too-large (details.max, details.matching). One row per seller order; no buyer name, ' +
      'email, phone or address. The file streams as an attachment.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({
    name: 'columns',
    required: false,
    description:
      'Comma-separated optional columns in the order shown; the first columns always leave. Absent: every column.',
  })
  @ApiQuery({
    name: 'ids',
    required: false,
    description:
      'Comma-separated ids of the selected rows (at most 100). With it exactly those orders leave, in the order given; the filter keys are then ignored. An id the list does not show refuses the whole request (404).',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: [
      'awaiting-acceptance',
      'preparing',
      'ready',
      'closed',
      'to-ship',
      'shipped',
      'delivered',
    ],
    description:
      'A fulfilment step or an accept-flow stage. awaiting-acceptance, preparing and ready are ' +
      'the parts of to-ship (waiting for an answer, accepted and not ready, ready and not handed ' +
      'over); closed is the cancelled orders (rejected, expired or cancelled).',
  })
  @ApiQuery({ name: 'from', required: false, description: 'ISO instant: paid at or after it.' })
  @ApiQuery({ name: 'to', required: false, description: 'ISO instant: paid before it.' })
  @ApiOkResponse({
    description:
      'text/csv; charset=utf-8 (seller-orders-<date>.csv) or an XLSX file, as an attachment',
  })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found (a selected id)' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large' })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportOrders.execute(context, { ...query });
    this.log(
      'ordering.seller-export-orders-route',
      context,
      result.ok ? 'exported' : result.error.code,
    );
    await sendOrdersExport(
      result,
      context,
      response,
      this.#logger,
      'ordering.seller-export-orders',
    );
  }

  @Get('waiting')
  @ApiOperation({
    summary: "How many of the shop's paid orders wait for an answer, and until when",
    description:
      'Needs ordering.seller-order.view. The panel asks it every 30 seconds and rings until no ' +
      'order waits. Counts and times only.',
  })
  @ApiOkResponse({ type: SellerWaitingOrdersBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async waiting(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerWaitingOrdersBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.waitingOrders.execute(context, {});
    this.log(
      'ordering.seller-view-waiting-orders-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerWaitingOrdersBody(result.value);
  }

  @Get(':sellerOrderId')
  @ApiOperation({
    summary: "One of the shop's paid orders",
    description: 'Needs ordering.seller-order.view.',
  })
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiOkResponse({ type: SellerOrderShipBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  async one(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { sellerOrderId });
    this.log('ordering.seller-view-order-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerOrderShipBody(result.value);
  }

  @Post('documents')
  @HttpCode(200)
  @ApiOperation({
    summary: "The documents of up to 50 of the shop's paid orders (packing slips)",
    description:
      'Needs ordering.seller-order.view. Body: {sellerOrderIds: 1 to 50 uuids}. Each id is read ' +
      "like the single document (its part only). Ids that are not the shop's, unknown or not " +
      'paid come back in `unavailable` without a reason. Not a write: it needs the CSRF header ' +
      'only because it carries a body.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ schema: { type: 'object', additionalProperties: false } })
  @ApiOkResponse({ type: OrderDocumentsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable',
  })
  async documents(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['sellerOrderIds']);
    if (invalid !== null) throw invalid;
    const result = await this.documentsOf.execute(context, {
      sellerOrderIds: (body as Record<string, unknown>).sellerOrderIds,
    });
    this.log(
      'ordering.seller-view-order-documents-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return {
      documents: result.value.documents.map(orderDocumentBody),
      unavailable: [...result.value.unavailable],
    };
  }

  @Get(':sellerOrderId/invoices')
  @ApiOperation({
    summary: "The invoice of one of the shop's paid orders (its part only)",
    description:
      "Needs ordering.seller-order.view. An empty list when there is none, also for another shop's " +
      "order. Never the buyer's name.",
  })
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiOkResponse({ type: InvoicesBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async invoices(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.invoicesOf.execute(context, { sellerOrderId });
    this.log(
      'ordering.seller-view-order-invoices-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return invoicesBody(result.value);
  }

  @Get(':sellerOrderId/document')
  @ApiOperation({
    summary: "The document of one of the shop's paid orders (its part only)",
    description:
      'Needs ordering.seller-order.view. ' +
      'Built from the values frozen at placement. An order confirmation (no number) while ' +
      'tax.invoice.enabled is off; on, 503 ordering.invoice-numbering-unavailable (numbering ' +
      'not built).',
  })
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiOkResponse({ type: OrderDocumentBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable',
  })
  async document(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.documentOf.execute(context, { sellerOrderId });
    this.log(
      'ordering.seller-view-order-document-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return orderDocumentBody(result.value);
  }

  @Post(':sellerOrderId/accept')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Accept a paid order: the shop will prepare it',
    description:
      'Needs ordering.seller-order.mark-ready (accepting is the first step of preparing). The ' +
      'body is an empty JSON object. A paid order waits for its seller to accept it (or reject ' +
      'it) before it can be prepared and marked ready; where the Market has no acceptance step ' +
      'every paid order is accepted at payment. Idempotent: a repeat answers the current state.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ schema: { type: 'object', additionalProperties: false } })
  @ApiOkResponse({ type: SellerOrderShipBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.seller-order-refunded (the order was cancelled) or ordering.fulfilment-conflict',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable (its deadline cannot be worked out now; nothing was written)',
  })
  async acceptOrder(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body);
    if (invalid !== null) throw invalid;
    const result = await this.accept.execute(context, { sellerOrderId });
    this.log(
      'ordering.seller-accept-order-route',
      context,
      result.ok ? 'accepted' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerOrderShipBody(result.value);
  }

  @Post(':sellerOrderId/ready')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Tell the platform a paid order is ready',
    description:
      'Needs ordering.seller-order.mark-ready. The body is an empty JSON object. The seller ' +
      'chooses no delivery method and no provider and never delivers: the platform books the ' +
      "delivery from the buyer's method (instant and same_day when the seller says ready, " +
      'scheduled at payment, pickup never). Idempotent: a repeat answers the current state.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ schema: { type: 'object', additionalProperties: false } })
  @ApiOkResponse({ type: SellerOrderShipBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.fulfilment-conflict (the order has already shipped), ' +
      'ordering.seller-order-not-accepted (accept it first) or ' +
      'ordering.seller-order-refunded (every unit was refunded: the order was cancelled)',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable (its deadline cannot be worked out now; nothing was written)',
  })
  async readyOrder(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body);
    if (invalid !== null) throw invalid;
    const result = await this.markReady.execute(context, { sellerOrderId });
    this.log(
      'ordering.seller-mark-order-ready-route',
      context,
      result.ok ? 'ready' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerOrderShipBody(result.value);
  }

  @Post(':sellerOrderId/unavailable')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark units of a paid order unavailable and refund them',
    description:
      'Needs ordering.seller-order.mark-unavailable (protected). Only before the order is ready: ' +
      'a ready, shipped or delivered order is 409 ordering.fulfilment-conflict. The units are ' +
      'refunded to the customer at once at their frozen price, with the rest of the shipping fee ' +
      'when nothing is left to send; the seller bears the refund (it is reversed in the seller ' +
      'ledger). One refund at a time per seller order (409 ordering.refund-in-progress). Off ' +
      'while tax.refundCredit.enabled is (409 ordering.refund-disabled). The body names ' +
      'expectedRefunds, the count of refunds not failed its page showed: a repeat after one went ' +
      'through is 409 conflict.retry, so units are never refunded twice. Never past what is ' +
      'left (422 ordering.refund-exceeds).',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ type: UnavailableRequestBody })
  @ApiOkResponse({ type: RefundBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.fulfilment-conflict, ordering.refund-disabled, ordering.refund-not-allowed, ' +
      'ordering.refund-in-progress, conflict.retry, ordering.refund-limit-reached (details.limit: ' +
      'count or amount; the cap of refunds in 24 hours an admin set) or ordering.refund-limit-unset ' +
      '(no cap set yet: seller refunds are refused)',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description:
      'ordering.refund-exceeds (details.fields), ordering.refund-tax-unknown or ordering.refund-rejected',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'ordering.refund-tax-unavailable or access.unavailable',
  })
  async unavailableUnits(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, UNAVAILABLE_BODY_KEYS);
    if (invalid !== null) throw invalid;
    const { lines, expectedRefunds } = body as { lines?: unknown; expectedRefunds?: unknown };
    const result = await this.markUnavailable.execute(context, {
      sellerOrderId,
      lines,
      expectedRefunds,
    });
    this.log(
      'ordering.seller-mark-unavailable-route',
      context,
      result.ok ? `refund-${result.value.state}` : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return refundBody(result.value);
  }

  @Post(':sellerOrderId/reject')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reject a paid order the shop cannot take, and refund it in full',
    description:
      'Needs ordering.seller-order.mark-unavailable (protected: it moves money). Only before the ' +
      'order is accepted: an accepted order is 409 ordering.seller-order-accepted (mark units ' +
      'unavailable instead), a ready one 409 ordering.cancel-too-late. The body names a reason ' +
      'from a fixed list. The whole seller order is cancelled and refunded to the customer at ' +
      'once, shipping included; the seller bears the refund. The other shops of the same order ' +
      'are not touched. Off while tax.refundCredit.enabled is (409 ordering.refund-disabled). ' +
      'Idempotent: a repeat answers the rejection already made.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ type: RejectRequestBody })
  @ApiOkResponse({ type: PartCancelBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields: reason)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.seller-order-accepted, ordering.cancel-too-late, ordering.seller-order-cancelled ' +
      '(cancelled another way), ordering.refund-disabled, ordering.refund-not-allowed, ' +
      'ordering.refund-in-progress or conflict.retry',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'ordering.refund-tax-unknown or ordering.refund-rejected',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'ordering.refund-tax-unavailable or access.unavailable',
  })
  async rejectOrder(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, REJECT_BODY_KEYS);
    if (invalid !== null) throw invalid;
    const { reason } = body as { reason?: unknown };
    const result = await this.reject.execute(context, { sellerOrderId, reason });
    this.log(
      'ordering.seller-reject-order-route',
      context,
      result.ok ? 'rejected' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return partCancelBody(result.value);
  }

  @Post(':sellerOrderId/confirm-pickup')
  @HttpCode(200)
  @ApiOperation({
    summary: "Confirm a pickup handover with the buyer's 4-digit code",
    description:
      'Needs ordering.seller-order.confirm-pickup. For a ready order the customer collects in ' +
      'person: the seller types the code the customer shows and a correct one records the order ' +
      'as collected (fulfilment delivered, no carrier). The seller never delivers. A wrong code ' +
      'is 422 ordering.pickup-code-invalid with details.attemptsLeft; the fifth wrong code locks ' +
      'the order (423 ordering.pickup-code-locked) until the customer asks for a new code. ' +
      'Idempotent: an order already collected answers its state.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ type: PickupConfirmRequest })
  @ApiOkResponse({ type: SellerOrderShipBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed (details.fields: code format, not exactly 4 digits)',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'ordering.fulfilment-conflict (not a pickup order, or not ready yet)',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'ordering.pickup-code-invalid (details.attemptsLeft)',
  })
  @ApiResponse({ status: 423, description: 'ordering.pickup-code-locked', ...ERROR })
  async confirmPickupOrder(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['code']);
    if (invalid !== null) throw invalid;
    const { code } = body as { code?: unknown };
    const result = await this.confirmPickup.execute(context, { sellerOrderId, code });
    // The code is never logged: only the outcome.
    this.log(
      'ordering.seller-confirm-pickup-route',
      context,
      result.ok ? 'collected' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerOrderShipBody(result.value);
  }

  @Post(':sellerOrderId/deliver')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark a shipped order delivered',
    description:
      'Needs ordering.seller-order.mark-delivered. The body is an empty JSON object. Only a ' +
      'shipped order can be delivered; otherwise 409 ordering.fulfilment-conflict.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ schema: { type: 'object', additionalProperties: false } })
  @ApiOkResponse({ type: SellerOrderShipBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'ordering.fulfilment-conflict' })
  async deliverOrder(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body);
    if (invalid !== null) throw invalid;
    const result = await this.deliver.execute(context, { sellerOrderId });
    this.log(
      'ordering.seller-deliver-order-route',
      context,
      result.ok ? 'delivered' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerOrderShipBody(result.value);
  }

  @Get(':sellerOrderId/notes')
  @ApiOperation({
    summary: "The shop's notes on one of its paid orders, newest first",
    description:
      'Needs ordering.seller-order.view. The shop only: never shown to the customer or the ' +
      'admins. The newest 100.',
  })
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiOkResponse({ type: SellerNoteListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async notes(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.notesOf.execute(context, { sellerOrderId });
    this.log(
      'ordering.seller-list-order-notes-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { notes: result.value.map(sellerNoteBody) };
  }

  @Post(':sellerOrderId/notes')
  @HttpCode(201)
  @ApiOperation({
    summary: "Write a note on one of the shop's paid orders",
    description:
      'Needs ordering.seller-order.view and ordering.seller-order.note; refused in an acting-as ' +
      'session. Plain text, 1 to 2000 characters after trimming; written once, never changed ' +
      "or removed. Stored sealed under the customer's account key (never in clear).",
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ type: SellerNoteRequestBody })
  @ApiResponse({ status: 201, type: SellerNoteBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: "ordering.customer-erased (the customer's account was erased)",
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async writeNote(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, SELLER_NOTE_BODY_KEYS);
    if (invalid !== null) throw invalid;
    const result = await this.addNote.execute(context, {
      sellerOrderId,
      body: (body as Record<string, unknown>).body,
    });
    this.log(
      'ordering.seller-add-order-note-route',
      context,
      result.ok ? 'written' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerNoteBody(result.value);
  }

  @Get(':sellerOrderId/activity')
  @ApiOperation({
    summary: "One of the shop's paid orders' activity timeline, oldest first",
    description:
      'Needs ordering.seller-order.view. Read-only: this seller order only, from payment on ' +
      '(paid, ready, shipped, delivered or collected, its refunds). Instants are UTC. No other ' +
      "shop's data, no notes, no customer details.",
  })
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiOkResponse({ type: OrderActivityBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async activity(
    @Call() context: CallContext,
    @Param('sellerOrderId') sellerOrderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.activityOf.execute(context, { sellerOrderId });
    this.log(
      'ordering.seller-view-order-activity-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return orderActivityBody(result.value);
  }

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
