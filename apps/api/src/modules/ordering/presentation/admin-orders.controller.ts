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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiUnprocessableEntityResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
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
import { AdminCancelOrder } from '../application/use-cases/admin-cancel-order.use-case';
import { ORDER_STAGES } from '../domain/fulfilment-stage';
import { DELIVERY_METHODS } from '../domain/delivery-method';
import { CANCEL_KINDS } from '../domain/order';
import { AdminExportOrderParts } from '../application/use-cases/admin-export-order-parts.use-case';
import { AdminExportOrders } from '../application/use-cases/admin-export-orders.use-case';
import { AdminListOrders } from '../application/use-cases/admin-list-orders.use-case';
import { AdminAddOrderNote } from '../application/use-cases/admin-add-order-note.use-case';
import { AdminListOrderNotes } from '../application/use-cases/admin-list-order-notes.use-case';
import { AdminMarkDeliveryChecked } from '../application/use-cases/admin-mark-delivery-checked.use-case';
import {
  DELIVERY_CHECK_BODY_KEYS,
  DeliveryCheckBody,
  DeliveryCheckRequestBody,
  deliveryCheckBody,
} from './delivery-check.dto';
import { AdminRebookDelivery } from '../application/use-cases/admin-rebook-delivery.use-case';
import { DeliveryRebookBody, deliveryRebookBody } from './delivery-rebook.dto';
import { AdminReissuePickupCode } from '../application/use-cases/admin-reissue-pickup-code.use-case';
import { AdminRefundOrder } from '../application/use-cases/admin-refund-order.use-case';
import { AdminViewOrderInvoices } from '../application/use-cases/admin-view-order-invoices.use-case';
import { AdminViewOrderDocument } from '../application/use-cases/admin-view-order-document.use-case';
import { AdminViewOrder } from '../application/use-cases/admin-view-order.use-case';
import { AdminViewOrderDelivery } from '../application/use-cases/admin-view-order-delivery.use-case';
import { AdminOrderDeliveryBody, adminOrderDeliveryBody } from './admin-order-delivery.dto';
import { AdminViewOrderActivity } from '../application/use-cases/admin-view-order-activity.use-case';
import { OrderActivityBody, orderActivityBody } from './order-activity.dto';
import { AdminOrderDetailBody, adminOrderDetailBody } from './admin-order-detail.dto';
import {
  AdminNoteBody,
  AdminNoteListBody,
  AdminNoteRequestBody,
  NOTE_BODY_KEYS,
  adminNoteBody,
} from './admin-order-notes.dto';
import { InvoicesBody, invoicesBody } from './invoices.dto';
import { OrderDocumentBody, orderDocumentBody } from './documents.dto';
import { sendOrdersExport } from './export-response';
import { closedBody, refusal } from './http-answers';
import {
  CANCEL_BODY_KEYS,
  CancelBody,
  CancelRequestBody,
  REFUND_BODY_KEYS,
  RefundBody,
  RefundRequestBody,
  cancelBody,
  refundBody,
} from './refunds.dto';
import { AdminOrderPageBody, adminOrderPageBody } from './orders.dto';
import { PickupReissueBody, pickupReissueBody } from './pickup-reissue.dto';

const ERROR = { type: Object };
const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

const parseLimit = (value: unknown): number | undefined =>
  value === undefined
    ? undefined
    : typeof value === 'string' && /^[0-9]{1,6}$/.test(value)
      ? Number(value)
      : -1;

/**
 * The admin order reads over HTTP: the Market's orders and one order, for support and oversight,
 * and (tax step 3, switched off) a refund of a seller order. The controller authenticates only;
 * each use case's gate needs `ordering.order.view`, the refund `ordering.order.refund`. A
 * customer's or another Market's order answers exactly as an unknown id. Every response is
 * `Cache-Control: no-store`.
 */
@ApiTags('ordering')
@RoutePopulation('admin')
@ReadsSession()
@Controller('ordering/admin/orders')
export class AdminOrdersController {
  readonly #logger = new Logger('AdminOrdersController');

  constructor(
    private readonly list: AdminListOrders,
    private readonly exportOrders: AdminExportOrders,
    private readonly exportParts: AdminExportOrderParts,
    private readonly view: AdminViewOrder,
    private readonly refund: AdminRefundOrder,
    private readonly documentOf: AdminViewOrderDocument,
    private readonly invoicesOf: AdminViewOrderInvoices,
    private readonly cancel: AdminCancelOrder,
    private readonly notesOf: AdminListOrderNotes,
    private readonly addNote: AdminAddOrderNote,
    private readonly activityOf: AdminViewOrderActivity,
    private readonly reissuePickup: AdminReissuePickupCode,
    private readonly deliveryOf: AdminViewOrderDelivery,
    private readonly markChecked: AdminMarkDeliveryChecked,
    private readonly rebook: AdminRebookDelivery,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The Market's orders, newest first (admin)",
    description: 'Needs ordering.order.view.',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['pending-payment', 'confirmed', 'cancelled'],
  })
  @ApiQuery({
    name: 'q',
    required: false,
    description:
      'An order id or a seller order id, exact, or an order reference (`MP-7K3D-9QXA`, a seller ' +
      'part `-2` optional): case, spaces, dashes and the `MP` prefix do not matter.',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description:
      'Customer name or store name, 2 to 80 characters, case insensitive, contained text. An ' +
      'order matches when its customer or one of its stores does. Customer names need ' +
      'identity.customer-account.view; without it only store names match. Works with every ' +
      'other filter, in page and cursor mode.',
  })
  @ApiQuery({
    name: 'cursor',
    required: false,
    description: 'The `nextCursor` of the previous page.',
  })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({
    name: 'page',
    required: false,
    description:
      'Page mode (List paging: page numbers): the page from 1. The answer carries `total`, `page` ' +
      'and `pageSize` and no cursor. page x pageSize may not pass 1,000,000 (`too-deep`); narrow the ' +
      'filter instead. `pageSize`, `sort` and `direction` need `page`.',
  })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({
    name: 'sort',
    required: false,
    enum: ['created', 'total', 'accept-by', 'ready'],
    description:
      '`accept-by`: the soonest open acceptance deadline of the order’s parts (the Awaiting ' +
      'acceptance queue, use with direction asc); `ready`: the oldest ready pickup part (the ' +
      'Pickup waiting queue, direction asc). Orders without one come last either way.',
  })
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
    name: 'paymentState',
    required: false,
    enum: ['none', 'authorised', 'captured', 'voided'],
  })
  @ApiQuery({ name: 'fulfilment', required: false, enum: ['to-ship', 'shipped', 'delivered'] })
  @ApiQuery({
    name: 'stage',
    required: false,
    enum: [...ORDER_STAGES],
    description:
      'A group (needs-action, in-progress, closed) or a chip. An open one keeps the orders with at ' +
      'least one part in the stage (an order can be in two chips); a closed one only the orders ' +
      'whose parts are ALL closed that were paid or cancelled. awaiting-payment is a pending ' +
      'order; cancelled is an order cancelled before payment or one with every part cancelled. ' +
      'The answer’s `stages` has the count of each, whatever the filter.',
  })
  @ApiQuery({
    name: 'deliveryMethod',
    required: false,
    enum: [...DELIVERY_METHODS],
    description:
      'Part filters: this, `attention`, `cancelKind`, `sellerId`, `fulfilment`, the paid and ' +
      'shipped times and the `stage` are met by ONE part of the order, never by two different ones.',
  })
  @ApiQuery({
    name: 'attention',
    required: false,
    enum: [
      'any',
      'no-carrier',
      'carrier-unknown',
      'cancel-unknown',
      'carrier-exception',
      'carrier-cancelled',
    ],
  })
  @ApiQuery({ name: 'cancelKind', required: false, enum: [...CANCEL_KINDS] })
  @ApiQuery({
    name: 'paidFrom',
    required: false,
    description: 'ISO instant: a part paid at or after it.',
  })
  @ApiQuery({ name: 'paidTo', required: false, description: 'ISO instant: a part paid before it.' })
  @ApiQuery({
    name: 'shippedFrom',
    required: false,
    description: 'ISO instant: a part shipped at or after it.',
  })
  @ApiQuery({
    name: 'shippedTo',
    required: false,
    description: 'ISO instant: a part shipped before it.',
  })
  @ApiQuery({
    name: 'sellerId',
    required: false,
    description: 'Orders with a part of this seller.',
  })
  @ApiQuery({
    name: 'accountId',
    required: false,
    description: 'Orders one customer account placed (the customer page’s Orders tab).',
  })
  @ApiQuery({
    name: 'from',
    required: false,
    description: 'ISO instant: placed at or after it. Page and cursor mode.',
  })
  @ApiQuery({ name: 'to', required: false, description: 'ISO instant: placed before it.' })
  @ApiOkResponse({ type: AdminOrderPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable, or ordering.search-unavailable when `search` could not run',
  })
  async orders(
    @Call() context: CallContext,
    @Query('status') status: unknown,
    @Query('q') q: unknown,
    @Query('cursor') cursor: unknown,
    @Query('limit') limit: unknown,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, {
      status,
      q,
      search: query['search'],
      cursor,
      limit: parseLimit(limit),
      page: parseLimit(query['page']),
      pageSize: parseLimit(query['pageSize']),
      sort: query['sort'],
      direction: query['direction'],
      paging: query['paging'],
      paymentState: query['paymentState'],
      fulfilment: query['fulfilment'],
      stage: query['stage'],
      deliveryMethod: query['deliveryMethod'],
      attention: query['attention'],
      cancelKind: query['cancelKind'],
      paidFrom: query['paidFrom'],
      paidTo: query['paidTo'],
      shippedFrom: query['shippedFrom'],
      shippedTo: query['shippedTo'],
      sellerId: query['sellerId'],
      accountId: query['accountId'],
      from: query['from'],
      to: query['to'],
    });
    this.log('ordering.admin-list-orders-route', context, result.ok ? 'listed' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return adminOrderPageBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    summary: 'The orders of the list as a CSV or XLSX file (admin)',
    description:
      'Needs ordering.order.view. The orders the list shows for the same filter (status, q, ' +
      'paymentState, fulfilment, sellerId, from, to), newest first, at most 10,000: more is 413 ' +
      'batch.too-large (details.max, details.matching) and the filter is narrowed. One row per ' +
      'order; no customer name or email. The file streams as an attachment. A text cell that ' +
      'starts with = + - @ is written with a leading quote.',
  })
  @ApiQuery({
    name: 'mode',
    required: false,
    enum: ['orders', 'parts'],
    description:
      '`orders` (default): one row per order, as above. `parts`: one row per seller part of the ' +
      'orders the list shows for the same filter, with the columns of the Shipments export ' +
      '(`columns` then names those; `ids` are seller order ids; `fleet` is not a filter here); ' +
      'order-parts-<day>.csv|xlsx.',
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
    enum: ['pending-payment', 'confirmed', 'cancelled'],
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({
    name: 'paymentState',
    required: false,
    enum: ['none', 'authorised', 'captured', 'voided'],
  })
  @ApiQuery({ name: 'fulfilment', required: false, enum: ['to-ship', 'shipped', 'delivered'] })
  @ApiQuery({ name: 'sellerId', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiOkResponse({
    description:
      'text/csv; charset=utf-8 (orders-<date>.csv) or an XLSX file (orders-<date>.xlsx), as an attachment',
  })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.order-not-found (a selected id)' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const { mode, ...filter } = query;
    // `orders` (the default): one row per order. `parts`: one row per seller part of those orders.
    const result =
      mode === undefined || mode === 'orders'
        ? await this.exportOrders.execute(context, filter)
        : mode === 'parts'
          ? await this.exportParts.execute(context, filter)
          : ({
              ok: false,
              error: { code: 'validation.failed', fields: [{ path: 'mode', code: 'value' }] },
            } as const);
    this.log(
      'ordering.admin-export-orders-route',
      context,
      result.ok ? 'exported' : result.error.code,
    );
    await sendOrdersExport(result, context, response, this.#logger, 'ordering.admin-export-orders');
  }

  @Get(':orderId')
  @ApiOperation({
    summary: 'One order (admin), with its refunds',
    description: 'Needs ordering.order.view.',
  })
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiOkResponse({ type: AdminOrderDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.order-not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async one(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { orderId });
    this.log('ordering.admin-view-order-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return adminOrderDetailBody(result.value);
  }

  @Get(':orderId/invoices')
  @ApiOperation({
    summary: 'The invoices of an order (admin)',
    description:
      'Needs ordering.order.view. One invoice per seller, as it was issued; an empty list when there ' +
      "is none. The buyer's name needs identity.customer-account.view; the seller's legal name and " +
      'tax number need sellers.business-details.view, and each such read is audited.',
  })
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiOkResponse({ type: InvoicesBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.order-not-found' })
  async invoices(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.invoicesOf.execute(context, { orderId });
    this.log(
      'ordering.admin-view-order-invoices-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return invoicesBody(result.value);
  }

  @Get(':orderId/document')
  @ApiOperation({
    summary: 'The document of an order (admin)',
    description:
      'Needs ordering.order.view. ' +
      'Built from the values frozen at placement. Always an order confirmation (no number): ' +
      'numbered tax invoices have routes of their own.',
  })
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiOkResponse({ type: OrderDocumentBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.order-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'ordering.document-not-available (not paid)' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable',
  })
  async document(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.documentOf.execute(context, { orderId });
    this.log(
      'ordering.admin-view-order-document-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return orderDocumentBody(result.value);
  }

  @Post(':orderId/seller-orders/:sellerOrderId/refunds')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Refund part or all of a seller order of a paid order (admin; real money on a server in live mode)',
    description:
      'Needs ordering.order.refund (protected). Off until the Market switch ' +
      'tax.refundCredit.enabled is on: 409 ordering.refund-disabled. Lines (units) and part or ' +
      'all of the shipping fee; the tax reversed comes from the tax frozen on the order. ' +
      'lossBearer is seller (default; the seller ledger is reversed) or platform (with a ' +
      'lossReasonCode; the seller keeps its share). One ' +
      'refund at a time per seller order (409 ordering.refund-in-progress while one is pending).',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ type: RefundRequestBody })
  @ApiOkResponse({ type: RefundBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.seller-order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.refund-disabled, ordering.refund-not-allowed, ordering.refund-in-progress or conflict.retry',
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
  async refundSellerOrder(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, REFUND_BODY_KEYS);
    if (invalid !== null) throw invalid;
    const { lines, shippingAmount, reason, lossBearer, lossReasonCode } = body as Record<
      string,
      unknown
    >;
    const result = await this.refund.execute(context, {
      orderId,
      sellerOrderId,
      lines,
      shippingAmount,
      reason,
      lossBearer,
      lossReasonCode,
    });
    this.log(
      'ordering.admin-refund-order-route',
      context,
      result.ok ? `refund-${result.value.state}` : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return refundBody(result.value);
  }

  @Post(':orderId/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Cancel a paid order and refund all of it (admin; real money on a server in live mode)',
    description:
      'Needs ordering.order.refund (protected). Off until the Market switch ' +
      'tax.refundCredit.enabled is on: 409 ordering.refund-disabled. Allowed only while no ' +
      'seller has marked its part ready (409 ordering.cancel-too-late: refund per seller ' +
      'instead). Writes one refund per seller order of everything left (units and shipping), ' +
      'all in one step, and stamps every seller order cancelled (cancelledAt) in that step: ' +
      'it can no longer be marked ready and the worker gives its stock back to inventory. Then ' +
      'each refund settles with Stripe. The stored status stays confirmed; the order answers ' +
      'cancelReason admin-cancelled and cancelledAt. Each refund answers its own state.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiBody({ type: CancelRequestBody })
  @ApiOkResponse({ type: CancelBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied (also an acting-as session) or request.csrf',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.refund-disabled, ordering.refund-not-allowed, ordering.cancel-too-late, ' +
      'ordering.refund-in-progress, ordering.cancel-nothing-left or conflict.retry',
  })
  @ApiUnprocessableEntityResponse({ ...ERROR, description: 'ordering.refund-tax-unknown' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'ordering.refund-tax-unavailable or access.unavailable',
  })
  async cancelOrder(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, CANCEL_BODY_KEYS);
    if (invalid !== null) throw invalid;
    const { reason, lossBearer, lossReasonCode } = body as Record<string, unknown>;
    const result = await this.cancel.execute(context, {
      orderId,
      reason,
      lossBearer,
      lossReasonCode,
    });
    this.log(
      'ordering.admin-cancel-order-route',
      context,
      result.ok ? `cancelled-${result.value.refunds.length}` : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return cancelBody(result.value);
  }

  @Post(':orderId/seller-orders/:sellerOrderId/pickup-code/reissue')
  @HttpCode(200)
  @RequiresStepUp('ordering.pickup-code.reissue')
  @ApiOperation({
    summary: 'Give the buyer of a ready pickup order a new pickup code (admin)',
    description:
      'Needs ordering.order.pickup-code-reissue (protected) and a fresh two-step proof of this ' +
      'admin (`POST identity/admin/step-up/verify` for ordering.pickup-code.reissue; without it ' +
      '403 second-factor.required with details.actionKey). Refused in an acting-as session. The ' +
      'old code stops working and a lock from wrong tries is lifted. The new code is made under ' +
      "the buyer's key and is never returned, logged or put in an event: the buyer reads it on " +
      'their own order. Only a pickup part that is ready and not collected has a code to renew. ' +
      'Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiOkResponse({ type: PickupReissueBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
      'second-factor.enrolment-required',
  })
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'ordering.order-not-found or ordering.seller-order-not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description: 'ordering.fulfilment-conflict (not a ready, uncollected pickup part)',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async reissuePickupCode(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, []);
    if (invalid !== null) throw invalid;
    const result = await this.reissuePickup.execute(context, { orderId, sellerOrderId });
    this.log(
      'ordering.admin-reissue-pickup-code-route',
      context,
      result.ok ? 'reissued' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return pickupReissueBody(result.value);
  }

  @Post(':orderId/seller-orders/:sellerOrderId/delivery-check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark a delivery flag as checked (admin)',
    description:
      'Needs ordering.order.view and ordering.order.delivery-check. Clears `carrier-unknown` or ' +
      '`cancel-unknown` on one seller order with a reason from a fixed list. `not-booked`, only for ' +
      '`carrier-unknown`, says that the courier holds nothing: the flag becomes `no-carrier`, so ' +
      'another courier can be booked. Books and cancels nothing. Refused in an acting-as session. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ type: DeliveryCheckRequestBody })
  @ApiOkResponse({ type: DeliveryCheckBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'ordering.order-not-found or ordering.seller-order-not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.fulfilment-conflict (no flag an admin can check on this part), ' +
      'ordering.carrier-delivery-active (a courier has it) or, for not-booked without the right ' +
      '`attempt`, ordering.carrier-try-open (details.openTry: the courier to ask, and when it was tried)',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable or ordering.carrier-unavailable (nothing changed)',
  })
  async markDeliveryChecked(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, DELIVERY_CHECK_BODY_KEYS);
    if (invalid !== null) throw invalid;
    const result = await this.markChecked.execute(context, {
      orderId,
      sellerOrderId,
      reason: (body as Record<string, unknown>).reason,
      attempt: (body as Record<string, unknown>).attempt,
    });
    this.log(
      'ordering.admin-mark-delivery-checked-route',
      context,
      result.ok ? 'checked' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return deliveryCheckBody(result.value);
  }

  @Post(':orderId/seller-orders/:sellerOrderId/delivery-rebook')
  @HttpCode(200)
  @RequiresStepUp('ordering.delivery.rebook')
  @ApiOperation({
    summary: 'Book another courier for a part (admin)',
    description:
      'Needs ordering.order.view and ordering.order.delivery-rebook (protected) and a fresh ' +
      'two-step proof of this admin (`POST identity/admin/step-up/verify` for ' +
      'ordering.delivery.rebook; without it 403 second-factor.required with details.actionKey). ' +
      'Refused in an acting-as session. Only a part flagged no-carrier, carrier-exception or ' +
      'carrier-cancelled, not cancelled and not refunded in full. Shipping closes the old booking ' +
      'first and never offers a fleet that already held one; the platform absorbs what the new ' +
      'fleet costs above what the buyer paid, up to the Market cap (above it the booking still ' +
      'goes ahead and is flagged). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiOkResponse({ type: DeliveryRebookBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
      'second-factor.enrolment-required',
  })
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'ordering.order-not-found or ordering.seller-order-not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.fulfilment-conflict (no flag an admin can rebook, or the part is closed)',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable or ordering.carrier-unavailable (nothing changed)',
  })
  async rebookDelivery(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, []);
    if (invalid !== null) throw invalid;
    const result = await this.rebook.execute(context, { orderId, sellerOrderId });
    this.log(
      'ordering.admin-rebook-delivery-route',
      context,
      result.ok ? result.value.outcome : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return deliveryRebookBody(result.value);
  }

  @Get(':orderId/delivery')
  @ApiOperation({
    summary: "The courier and fleet cost of an order's seller parts (admin)",
    description:
      'Needs ordering.order.view; the carrier reference, tracking link and fleet cost also need ' +
      'shipping.carrier-delivery.view. Without it, or when shipping fails, `available` is false.',
  })
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiOkResponse({ type: AdminOrderDeliveryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.order-not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async delivery(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.deliveryOf.execute(context, { orderId });
    this.log(
      'ordering.admin-view-order-delivery-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return adminOrderDeliveryBody(result.value);
  }

  @Get(':orderId/notes')
  @ApiOperation({
    summary: "An order's internal notes, newest first (admin)",
    description:
      'Needs ordering.order.view. Admins only: never shown to the customer or the seller. ' +
      'The newest 100.',
  })
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiOkResponse({ type: AdminNoteListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.order-not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async notes(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.notesOf.execute(context, { orderId });
    this.log(
      'ordering.admin-list-order-notes-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { notes: result.value.map(adminNoteBody) };
  }

  @Post(':orderId/notes')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Write an internal note on an order (admin)',
    description:
      'Needs ordering.order.view and ordering.order.note. Plain text, 1 to 2000 characters ' +
      'after trimming; written once, never changed or removed. Stored sealed under the ' +
      "customer's account key (never in clear).",
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiBody({ type: AdminNoteRequestBody })
  @ApiCreatedResponse({ type: AdminNoteBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.order-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: "ordering.customer-erased (the customer's account was erased)",
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async writeNote(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, NOTE_BODY_KEYS);
    if (invalid !== null) throw invalid;
    const result = await this.addNote.execute(context, {
      orderId,
      body: (body as Record<string, unknown>).body,
    });
    this.log(
      'ordering.admin-add-order-note-route',
      context,
      result.ok ? 'written' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return adminNoteBody(result.value);
  }

  @Get(':orderId/activity')
  @ApiOperation({
    summary: "An order's activity timeline, oldest first (admin)",
    description:
      'Needs ordering.order.view. Read-only, derived from the order, its seller orders and its ' +
      'refunds: placed, paid or cancelled, ready, shipped, delivered or collected, refunds ' +
      'requested and settled. Instants are UTC. No notes, names or addresses.',
  })
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiOkResponse({ type: OrderActivityBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ordering.order-not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async activity(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.activityOf.execute(context, { orderId });
    this.log(
      'ordering.admin-view-order-activity-route',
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
