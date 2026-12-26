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
import { AdminListDeliveryCosts } from '../application/use-cases/admin-list-delivery-costs.use-case';
import { AdminExportDeliveryCosts } from '../application/use-cases/admin-export-delivery-costs.use-case';
import { sendOrdersExport } from './export-response';
import {
  COURIER_METHODS,
  DELIVERY_COST_SORT_KEYS,
  DELIVERY_COST_TABS,
} from '../domain/admin-delivery-cost-list';
import { DeliveryCostPageBody, deliveryCostPageBody } from './admin-delivery-cost-list.dto';
import { refusal } from './http-answers';

const ERROR = { type: Object };

const parseWhole = (value: unknown): number | undefined =>
  value === undefined
    ? undefined
    : typeof value === 'string' && /^[0-9]{1,6}$/.test(value)
      ? Number(value)
      : -1;

/**
 * The admin Delivery costs list (Fulfilment > Delivery costs): the paid seller orders with a courier
 * quote, one row each, with the platform's cost beyond the quote. Read only. The controller
 * authenticates only; the use case's gate needs `ordering.order.view`. Every response is
 * `Cache-Control: no-store`.
 */
@ApiTags('ordering')
@RoutePopulation('admin')
@ReadsSession()
@Controller('ordering/admin/delivery-costs')
export class AdminDeliveryCostsController {
  readonly #logger = new Logger('AdminDeliveryCostsController');

  constructor(
    private readonly list: AdminListDeliveryCosts,
    private readonly exportList: AdminExportDeliveryCosts,
  ) {}

  @Get()
  @ApiOperation({
    deprecated: true,
    summary: "The Market's delivery costs, newest payment first (admin)",
    description:
      'Replaced by GET reporting/admin/deliveries; goes once the panel reads that one. ' +
      'Needs ordering.order.view. Follows the List paging setting: page numbers with a total ' +
      '(page x pageSize may not pass 1,000,000, `too-deep`), or Previous/Next with `cursor` and ' +
      '`limit`, which also reaches rows past 1,000,000. The fallback, fee and net fields come from ' +
      'shipping and need shipping.carrier-delivery.view (`costsAvailable`); no filter or sort uses them.',
  })
  @ApiQuery({ name: 'page', required: false, description: 'From 1; default 1.' })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({
    name: 'cursor',
    required: false,
    description:
      'Previous/Next paging: the nextCursor of the page before. Newest payment first; not with page, pageSize, sort or direction.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Previous/Next paging: 1 to 100 rows; default 25.',
  })
  @ApiQuery({ name: 'sort', required: false, enum: DELIVERY_COST_SORT_KEYS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'tab', required: false, enum: DELIVERY_COST_TABS })
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'A seller order or order id, or an order reference, exact.',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description:
      'Customer name or store name, 2 to 80 characters. Customer names need identity.customer-account.view; without it only store names match.',
  })
  @ApiQuery({ name: 'deliveryMethod', required: false, enum: COURIER_METHODS })
  @ApiQuery({ name: 'fleet', required: false, description: 'The fleet code quoted at placement.' })
  @ApiQuery({ name: 'sellerId', required: false, description: "One seller's deliveries." })
  @ApiQuery({ name: 'paidFrom', required: false, description: 'ISO instant: paid at or after.' })
  @ApiQuery({ name: 'paidTo', required: false, description: 'ISO instant: paid before.' })
  @ApiOkResponse({ type: DeliveryCostPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable, or ordering.search-unavailable when `search` could not run',
  })
  async deliveryCosts(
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
      tab: query['tab'],
      q: query['q'],
      search: query['search'],
      deliveryMethod: query['deliveryMethod'],
      fleet: query['fleet'],
      sellerId: query['sellerId'],
      paidFrom: query['paidFrom'],
      paidTo: query['paidTo'],
    });
    this.#logger.log({
      msg: 'ordering.admin-list-delivery-costs-route',
      outcome: result.ok ? 'listed' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return deliveryCostPageBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    deprecated: true,
    summary: 'The delivery costs of the list as a CSV or XLSX file (admin)',
    description:
      'Replaced by GET reporting/admin/deliveries; goes once the panel reads that one. ' +
      'Needs ordering.order.view. The selected rows (`ids`) or every row matching the same filter as the list (tab, q, search, deliveryMethod, fleet, sellerId, paidFrom, paidTo), newest payment first, at most 10,000: more is 413 batch.too-large (details.max, details.total). No paging or sort keys. Columns: the fixed ones (order, stage) and the `columns` given, in that order; without `columns`, every column. A money value is two columns (a plain decimal in major units, then its currency); times are ISO 8601 with the offset of `zone`. Customer name and email only with identity.customer-account.view (empty cells otherwise); the fleet price, margin, fallback, absorbed, fees and net columns only with shipping.carrier-delivery.view. Streams as an attachment: delivery-costs-<day>.csv|xlsx. CSV text cells that start with = + - @ get a leading quote; XLSX cells are all strings.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({
    name: 'columns',
    required: false,
    description:
      'Comma-separated, in the order shown: sellerOrderId, store, customer, paid, delivery, fleet, fleetPrice, margin, buyerPaid, fallback, absorbed, fees, net, overCap.',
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
      msg: 'ordering.admin-export-delivery-costs-route',
      outcome: result.ok ? 'exported' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    await sendOrdersExport(
      result,
      context,
      response,
      this.#logger,
      'ordering.admin-export-delivery-costs',
    );
  }
}
