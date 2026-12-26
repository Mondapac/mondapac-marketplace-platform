import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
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
import { AdminListShipments } from '../application/use-cases/admin-list-shipments.use-case';
import { AdminExportShipments } from '../application/use-cases/admin-export-shipments.use-case';
import { sendOrdersExport } from './export-response';
import {
  COURIER_TABS,
  PICKUP_TABS,
  SHIPMENT_SORT_KEYS,
  SHIPMENT_STAGES,
} from '../domain/admin-shipment-list';
import { DELIVERY_METHODS } from '../domain/delivery-method';
import { CANCEL_KINDS } from '../domain/order';
import { ShipmentListPageBody, shipmentListPageBody } from './admin-shipment-list.dto';
import { refusal } from './http-answers';

const ERROR = { type: Object };

const parseWhole = (value: unknown): number | undefined =>
  value === undefined
    ? undefined
    : typeof value === 'string' && /^[0-9]{1,6}$/.test(value)
      ? Number(value)
      : -1;

/**
 * The admin Shipments list (Sales > Shipments): the seller orders of the Market's paid orders,
 * one row each. Read only. The controller authenticates only; the use case's gate needs
 * `ordering.order.view`. Every response is `Cache-Control: no-store`.
 */
@ApiTags('ordering')
@RoutePopulation('admin')
@ReadsSession()
@Controller('ordering/admin/shipments')
export class AdminShipmentsController {
  readonly #logger = new Logger('AdminShipmentsController');

  constructor(
    private readonly list: AdminListShipments,
    private readonly exportList: AdminExportShipments,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The Market's shipments, newest payment first (admin)",
    description:
      'Needs ordering.order.view. Follows the List paging setting: page numbers with a total ' +
      '(page x pageSize may not pass 1,000,000, `too-deep`), or Previous/Next with `cursor` and ' +
      '`limit`, which also reaches rows past 1,000,000.',
  })
  @ApiQuery({ name: 'page', required: false, description: 'From 1; default 1.' })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({
    name: 'cursor',
    required: false,
    description:
      'Previous/Next paging (List paging prev-next, or past row 1,000,000): the nextCursor of the ' +
      'page before. Newest payment first; not with page, pageSize, sort or direction.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Previous/Next paging: 1 to 100 rows; default 25.',
  })
  @ApiQuery({ name: 'sort', required: false, enum: SHIPMENT_SORT_KEYS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'stage', required: false, enum: SHIPMENT_STAGES })
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'A seller order or order id, or a tracking reference, exact.',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description:
      'Customer name or store name, 2 to 80 characters. Customer names need ' +
      'identity.customer-account.view; without it only store names match.',
  })
  @ApiQuery({
    name: 'courier',
    required: false,
    enum: COURIER_TABS,
    description:
      'A courier tab: only parts that have or need a courier (not pickups), by fleet stage. ' +
      'waiting: ready, no courier booked; problems; booked: not picked up; on-the-way; delivered; all.',
  })
  @ApiQuery({
    name: 'pickup',
    required: false,
    enum: PICKUP_TABS,
    description:
      'A pickup tab: only pickup parts, by where the handover stands. waiting: ready, not ' +
      'collected; collected; uncollected: cancelled because nobody collected in time; all.',
  })
  @ApiQuery({ name: 'deliveryMethod', required: false, enum: DELIVERY_METHODS })
  @ApiQuery({
    name: 'costOverCap',
    required: false,
    enum: ['true'],
    description: 'Only open seller orders flagged Cost over cap (not a courier problem).',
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
  @ApiQuery({
    name: 'cancelKind',
    required: false,
    enum: CANCEL_KINDS,
    description: 'Who cancelled it (cancelled seller orders only).',
  })
  @ApiQuery({ name: 'fleet', required: false, description: 'The fleet code quoted at placement.' })
  @ApiQuery({ name: 'sellerId', required: false, description: "One seller's shipments." })
  @ApiQuery({ name: 'paidFrom', required: false, description: 'ISO instant: paid at or after.' })
  @ApiQuery({ name: 'paidTo', required: false, description: 'ISO instant: paid before.' })
  @ApiQuery({
    name: 'shippedFrom',
    required: false,
    description: 'ISO instant: shipped at or after.',
  })
  @ApiQuery({ name: 'shippedTo', required: false, description: 'ISO instant: shipped before.' })
  @ApiOkResponse({ type: ShipmentListPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable, or ordering.search-unavailable when `search` could not run',
  })
  async shipments(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, {
      page: parseWhole(query['page']),
      pageSize: parseWhole(query['pageSize']),
      cursor: query['cursor'],
      limit: parseWhole(query['limit']),
      sort: query['sort'],
      direction: query['direction'],
      stage: query['stage'],
      q: query['q'],
      search: query['search'],
      deliveryMethod: query['deliveryMethod'],
      attention: query['attention'],
      costOverCap: query['costOverCap'],
      courier: query['courier'],
      pickup: query['pickup'],
      cancelKind: query['cancelKind'],
      fleet: query['fleet'],
      sellerId: query['sellerId'],
      paidFrom: query['paidFrom'],
      paidTo: query['paidTo'],
      shippedFrom: query['shippedFrom'],
      shippedTo: query['shippedTo'],
    });
    this.#logger.log({
      msg: 'ordering.admin-list-shipments-route',
      outcome: result.ok ? 'listed' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return shipmentListPageBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    summary: 'The shipments of the list as a CSV or XLSX file (admin)',
    description:
      'Needs ordering.order.view. The selected rows (`ids`) or every row matching ' +
      'the same filter as the list (stage, q, search, deliveryMethod, attention, cancelKind, fleet, sellerId, paidFrom, paidTo, shippedFrom, shippedTo), ' +
      'newest payment first, at most 10,000: more is 413 batch.too-large (details.max, details.total) and ' +
      'the filter is narrowed. No paging or sort keys. Columns: the fixed ones (order, stage) and ' +
      'the `columns` given, in that order; without `columns`, every column. A money value is ' +
      'two columns (a plain decimal in major units, then its currency); times are ISO 8601 ' +
      'with the offset of `zone`. Customer name and email only with ' +
      'identity.customer-account.view (empty cells otherwise). Streams as an attachment: ' +
      'shipments-<day>.csv|xlsx. CSV text cells that start with = + - @ get a leading quote; XLSX cells are ' +
      'all strings.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({
    name: 'columns',
    required: false,
    description:
      'Comma-separated, in the order shown: sellerOrderId, store, customer, paid, delivery, carrier, carrierProgress, fleet, acceptBy, ready, collectBy, shipped, delivered, cancellation, shipping, total, refunded. carrierProgress (progress, carrier status, when the platform recorded it) is empty without shipping.carrier-delivery.view.',
  })
  @ApiQuery({
    name: 'ids',
    required: false,
    description: 'Comma-separated seller order ids, at most 200, with or instead of the filter.',
  })
  @ApiQuery({
    name: 'zone',
    required: false,
    description: "IANA time zone of the times and the file's day; default the Market's.",
  })
  @ApiOkResponse({ description: 'text/csv; charset=utf-8 or an .xlsx workbook, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable, or ordering.search-unavailable when `search` could not run',
  })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportList.execute(context, { ...query });
    this.#logger.log({
      msg: 'ordering.admin-export-shipments-route',
      outcome: result.ok ? 'exported' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    await sendOrdersExport(
      result,
      context,
      response,
      this.#logger,
      'ordering.admin-export-shipments',
    );
  }
}
