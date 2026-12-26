import { Controller, Get, HttpException, Logger, Query, Res } from '@nestjs/common';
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
import { ACCESS_DENIED_STATUS, type AccessDenied } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  DELIVERY_EXPORT_COLUMNS,
  type DeliveryExportFailure,
  ExportDeliveries,
} from '../application/use-cases/export-deliveries.use-case';
import {
  DELIVERY_FILTER_KEYS,
  DELIVERY_PAGING_KEYS,
  ListDeliveries,
} from '../application/use-cases/list-deliveries.use-case';
import {
  COST_STATUS_FILTERS,
  DELIVERY_LIST_METHODS,
  DELIVERY_SORT_KEYS,
  DELIVERY_TABS,
  FREE_DELIVERY_FILTERS,
} from '../domain/delivery-list';
import { sendExportFile } from './daily-export-response';
import { deliveriesPageBody, DeliveriesPageBody } from './deliveries.dto';

const ERROR = { type: Object };
const KEYS: readonly string[] = [...DELIVERY_FILTER_KEYS, ...DELIVERY_PAGING_KEYS];
const NUMBERS: readonly string[] = ['page', 'pageSize', 'limit'];

const optional = (name: string, description: string, values?: readonly string[]) =>
  ApiQuery({
    name,
    required: false,
    description,
    ...(values === undefined ? {} : { enum: [...values] }),
  });

/** The filter of the list and of its file. */
const FILTERS = [
  optional('tab', 'loss needs shipping.carrier-delivery.view.', DELIVERY_TABS),
  optional('q', 'A seller order or order id, or an order reference, exact.'),
  optional(
    'search',
    'Customer name or store name, 2 to 80 characters. Customer names need identity.customer-account.view; without it only store names match.',
  ),
  optional('deliveryMethod', 'The delivery method.', DELIVERY_LIST_METHODS),
  optional('fleet', 'The fleet code quoted at placement.'),
  optional(
    'courier',
    "The booked courier, else the quoted one (the report's Courier breakdown), or not-recorded. Needs shipping.carrier-delivery.view.",
  ),
  optional('state', 'The region code of the drop-off, or not-recorded.'),
  optional('freeDelivery', 'Discounted deliveries by their reason.', FREE_DELIVERY_FILTERS),
  optional(
    'costStatus',
    '`known`: confirmed or estimate, as the report counts. Needs shipping.carrier-delivery.view.',
    COST_STATUS_FILTERS,
  ),
  optional('sellerId', "One seller's deliveries."),
  optional('from', 'Paid on or after this Market day (YYYY-MM-DD), as in the report.'),
  optional('to', 'Paid on or before this Market day (YYYY-MM-DD).'),
];
const Filters = (): MethodDecorator => (target, key, descriptor) => {
  for (const decorate of [...FILTERS].reverse()) decorate(target, key, descriptor);
};

const invalid = (fields: readonly { readonly path: string; readonly code: string }[]) => ({
  statusCode: 400,
  code: 'validation.failed',
  details: { fields },
});

function refusalBody(error: DeliveryExportFailure | AccessDenied) {
  switch (error.code) {
    case 'validation.failed':
      return invalid(error.fields);
    case 'batch.too-large': {
      const { code, ...details } = error;
      return { statusCode: 413, code, details };
    }
    case 'reporting.search-unavailable':
      return { statusCode: 503, code: error.code };
    default:
      return { statusCode: ACCESS_DENIED_STATUS[error.code], code: error.code };
  }
}

/**
 * The Deliveries list of the delivery cost page (PR 2.3) and its file. The controller authenticates
 * only. `Cache-Control: no-store`. Logs codes and ids of the request, never a name or a figure.
 */
@ApiTags('reporting')
@RoutePopulation('admin')
@ReadsSession()
@Controller('reporting/admin/deliveries')
export class DeliveriesController {
  readonly #logger = new Logger('DeliveriesController');

  constructor(
    private readonly list: ListDeliveries,
    private readonly exportList: ExportDeliveries,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The Market's courier deliveries with what they cost, newest payment first",
    description:
      'Needs ordering.order.view; only a platform admin acting as themselves. One row per paid ' +
      'courier seller order, from the figures the delivery cost report adds up, so a range of ' +
      'Market days here holds the rows of the same range there. What the platform paid (`costs`, ' +
      'the Loss tab and its count, the filters courier and costStatus) needs ' +
      'shipping.carrier-delivery.view: without it `costs` is null, those filters are 403 and a ' +
      'sort by cost falls back to the newest payment. Follows the List paging setting: page ' +
      'numbers with a total (page x pageSize may not pass 1,000,000, `too-deep`), or Previous/Next ' +
      'with `cursor` and `limit`. Replaces GET ordering/admin/delivery-costs.',
  })
  @optional('page', 'From 1; default 1.')
  @optional('pageSize', '1 to 100; default 25.')
  @optional(
    'cursor',
    'Previous/Next paging: the nextCursor of the page before. Newest payment first; not with page, pageSize, sort or direction.',
  )
  @optional('limit', 'Previous/Next paging: 1 to 100 rows; default 25.')
  @optional(
    'sort',
    'Rows without the figure come last. result, courier-cost, fleet-price and margin need shipping.carrier-delivery.view.',
    DELIVERY_SORT_KEYS,
  )
  @optional('direction', 'Default desc.', ['asc', 'desc'])
  @Filters()
  @ApiOkResponse({ type: DeliveriesPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description:
      'access.unavailable, or reporting.search-unavailable when `search` or `q` could not run',
  })
  async deliveries(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DeliveriesPageBody> {
    response.setHeader('Cache-Control', 'no-store');
    const unknown = Object.keys(query)
      .filter((key) => !KEYS.includes(key))
      .sort()
      .slice(0, 10)
      .map((key) => ({ path: key.slice(0, 64), code: 'unknown-field' }));
    if (unknown.length > 0) throw new HttpException(invalid(unknown), 400);
    const input = Object.fromEntries(
      Object.entries(query).map(([key, value]) => [
        key,
        NUMBERS.includes(key) && typeof value === 'string' && /^[0-9]{1,6}$/.test(value)
          ? Number(value)
          : value,
      ]),
    );
    const result = await this.list.execute(context, input);
    this.#logger.log({
      msg: 'reporting.deliveries',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (result.ok) return deliveriesPageBody(result.value);
    const body = refusalBody(result.error);
    throw new HttpException(body, body.statusCode);
  }

  @Get('export')
  @ApiOperation({
    summary: 'The Deliveries list as a CSV or XLSX file',
    description:
      'The keys and the filter of the list (no paging or sort keys): the chosen rows (`ids`) or ' +
      'every row of the filter, newest payment first, at most 10,000; more is 413 batch.too-large ' +
      '(details.max, details.total). The file has the order id and the stage, then the `columns` ' +
      'in their order; without `columns`, every one. A money value is two columns (a decimal in ' +
      'major units, then its currency); times are ISO 8601 with the offset of `zone`. Customer ' +
      'cells need identity.customer-account.view and cost cells shipping.carrier-delivery.view: ' +
      'empty otherwise. A cost that is not known is empty too, with its reason in Cost status. ' +
      'Streams as an attachment: delivery-costs-<day>.csv|xlsx.',
  })
  @optional('format', 'Default csv.', ['csv', 'xlsx'])
  @optional('columns', `Comma-separated: ${DELIVERY_EXPORT_COLUMNS.join(', ')}.`)
  @optional('ids', 'Comma-separated seller order ids, at most 200, within the filter.')
  @optional('zone', "IANA time zone of the times and the file's day; default the Market's.")
  @Filters()
  @ApiOkResponse({ description: 'text/csv; charset=utf-8 or an .xlsx workbook, as an attachment' })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed (details.fields; search with too-broad, unknown-field)',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable, or reporting.search-unavailable',
  })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportList.execute(context, { ...query });
    const msg = 'reporting.deliveries-export';
    if (result.ok) return sendExportFile(result.value, context, response, this.#logger, msg);
    this.#logger.log({
      msg,
      outcome: result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    const body = refusalBody(result.error);
    response.setHeader('Cache-Control', 'no-store');
    response.status(body.statusCode).json(body);
  }
}
