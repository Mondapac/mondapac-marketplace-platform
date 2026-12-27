import { applyDecorators, Controller, Get, Logger, Param, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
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
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { EXPORT_FORMATS } from '../../../platform/list-export';
import { LIST_PAGING_MODES } from '../../../platform/list-query';
import { DownloadOwnPayoutStatement } from '../application/use-cases/download-own-payout-statement.use-case';
import { DownloadPayoutStatement } from '../application/use-cases/download-payout-statement.use-case';
import { ExportOwnPayoutOrders } from '../application/use-cases/export-own-payout-orders.use-case';
import { ExportPayoutOrders } from '../application/use-cases/export-payout-orders.use-case';
import { ListOwnPayoutOrders } from '../application/use-cases/list-own-payout-orders.use-case';
import { ListPayoutOrders } from '../application/use-cases/list-payout-orders.use-case';
import { ViewOwnPayout } from '../application/use-cases/view-own-payout.use-case';
import {
  PAYOUT_ORDER_EXPORT_COLUMNS,
  PAYOUT_ORDER_SORT_KEYS,
  PAYOUT_ORDER_VIEWS,
} from '../domain/payout-breakdown';
import { refusal } from './http-answers';
import { numbersOf, sendExport } from './list-export-route';
import {
  ownPayoutDetailBody,
  OwnPayoutDetailBody,
  payoutOrdersBody,
  PayoutOrdersBody,
} from './payout-orders.dto';

const ERROR = { type: Object };
const PAYOUT_ID = { name: 'payoutId', format: 'uuid' };

const refusals = () =>
  applyDecorators(
    ApiParam(PAYOUT_ID),
    ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' }),
    ApiUnauthorizedResponse({
      ...ERROR,
      description: 'access.unauthenticated or session.invalid',
    }),
    ApiForbiddenResponse({ ...ERROR, description: 'access.denied' }),
    ApiNotFoundResponse({
      ...ERROR,
      description:
        'commission-payouts.payout-not-found, or commission-payouts.payout-order-not-found for ' +
        'an id of an export that is not in the payout',
    }),
  );
const selector = () =>
  applyDecorators(
    ApiQuery({ name: 'view', required: false, enum: PAYOUT_ORDER_VIEWS }),
    ApiQuery({
      name: 'q',
      required: false,
      description: 'An order reference, or an order or seller order id, exact.',
    }),
    ApiQuery({ name: 'from', required: false, description: 'Paid at or after (ISO instant).' }),
    ApiQuery({ name: 'to', required: false, description: 'Paid before (ISO instant).' }),
    ApiQuery({ name: 'minAmount', required: false, description: 'The net, minor units.' }),
    ApiQuery({ name: 'maxAmount', required: false, description: 'The net, minor units.' }),
    ApiQuery({ name: 'sort', required: false, enum: PAYOUT_ORDER_SORT_KEYS }),
    ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] }),
    ApiServiceUnavailableResponse({
      ...ERROR,
      description: 'commission-payouts.search-unavailable or commission-payouts.unavailable',
    }),
  );
const listRoute = (needs: string) =>
  applyDecorators(
    ApiOperation({
      summary: 'What each order gave the payout',
      description:
        `Needs ${needs}. Sales, delivery, commission, refunds and net of each order as they stood ` +
        'when the payout was made: a refund after it belongs to a later payout. The rate is the ' +
        'one stored with the order. `view`: all (default), refunded, or other (a dispute or ' +
        'cashback). `paging` is pages (default, with the total) or prev-next (no total); page, ' +
        'pageSize (1 to 100, default 25), sort (paid, net, sales, commission, refunds; default ' +
        'paid) and direction (default desc) work in both. `totals`, `netted`, `transfer` and ' +
        '`wholeCounts` cover the whole payout; `counts` follow the date and amount filters.',
    }),
    refusals(),
    selector(),
    ApiQuery({ name: 'page', required: false }),
    ApiQuery({ name: 'pageSize', required: false }),
    ApiQuery({ name: 'paging', required: false, enum: LIST_PAGING_MODES }),
    ApiOkResponse({ type: PayoutOrdersBody }),
  );
const exportRoute = (needs: string) =>
  applyDecorators(
    ApiOperation({
      summary: 'Export the orders of the payout as a file',
      description:
        `Needs ${needs}. \`format\` is csv (default) or xlsx. \`columns\`: the optional columns ` +
        `in the order shown (${PAYOUT_ORDER_EXPORT_COLUMNS.join(', ')}); Order, Sales, Delivery, ` +
        'Commission, Refunds, Net and Currency are always there. The orders are `ids` (seller ' +
        'order ids, at most 200) or the selector keys of the list, at most 10,000 (more: ' +
        'batch.too-large with the total).',
    }),
    refusals(),
    selector(),
    ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS }),
    ApiQuery({ name: 'columns', required: false }),
    ApiQuery({ name: 'ids', required: false }),
    ApiOkResponse({ description: 'payout-orders-<date>.csv or .xlsx, as an attachment' }),
    ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' }),
  );
const statementRoute = (needs: string) =>
  applyDecorators(
    ApiOperation({
      summary: 'The statement of the payout as a file',
      description:
        `Needs ${needs}. \`format\` is csv (default) or xlsx. Every order of the payout with its ` +
        'parts, the total, what was kept against what the seller owes and the transfer. Dates ' +
        'are in the store zone. It is not a tax invoice.',
    }),
    refusals(),
    ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS }),
    ApiOkResponse({ description: 'payout-statement-<id>-<day>.csv or .xlsx, as an attachment' }),
    ApiServiceUnavailableResponse({
      ...ERROR,
      description: 'commission-payouts.unavailable (the store zone could not be read)',
    }),
  );

type QueryMap = Record<string, unknown>;

/** The answer of a read, or its refusal; logged with the outcome, never an id or a search text. */
function answer<T, B>(
  result: Result<T, { readonly code: string }>,
  body: (value: T) => B,
  context: CallContext,
  response: Response,
  logger: Logger,
  msg: string,
): B {
  response.setHeader('Cache-Control', 'no-store');
  logger.log({
    msg,
    outcome: result.ok ? 'read' : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (!result.ok) throw refusal(result.error, context, logger);
  return body(result.value);
}

const ADMIN_KEY = 'commission-payouts.payout.view and commission-payouts.settlement.view';
const SELLER_KEY = "commission-payouts.earnings.view; the seller's own payouts only";

/** The orders of one payout, for admins (accounting PR 2.4). Every answer is `no-store`. */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin/payouts/:payoutId')
export class AdminPayoutOrdersController {
  readonly #logger = new Logger('AdminPayoutOrdersController');

  constructor(
    private readonly list: ListPayoutOrders,
    private readonly exportOrders: ExportPayoutOrders,
    private readonly statement: DownloadPayoutStatement,
  ) {}

  @Get('orders')
  @listRoute(ADMIN_KEY)
  async orders(
    @Call() context: CallContext,
    @Param('payoutId') payoutId: string,
    @Query() query: QueryMap,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.list.execute(context, { ...numbersOf(query), payoutId });
    const msg = 'commission-payouts.list-payout-orders-route';
    return answer(result, payoutOrdersBody, context, response, this.#logger, msg);
  }

  @Get('orders/export')
  @exportRoute(ADMIN_KEY)
  async ordersFile(
    @Call() context: CallContext,
    @Param('payoutId') payoutId: string,
    @Query() query: QueryMap,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportOrders.execute(context, { ...query, payoutId });
    const msg = 'commission-payouts.export-payout-orders-route';
    await sendExport(response, result, context, this.#logger, msg);
  }

  @Get('statement')
  @statementRoute(ADMIN_KEY)
  async statementFile(
    @Call() context: CallContext,
    @Param('payoutId') payoutId: string,
    @Query() query: QueryMap,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.statement.execute(context, { ...query, payoutId });
    const msg = 'commission-payouts.download-payout-statement-route';
    await sendExport(response, result, context, this.#logger, msg);
  }
}

/**
 * One payout of the signed-in seller and its orders. Registered after `SellerPayoutsController`,
 * so `payouts/next` and `payouts/export` are never read as a payout id. Another seller's payout
 * and a voided one answer like an unknown one.
 */
@ApiTags('commission-payouts')
@RoutePopulation('seller')
@ReadsSession()
@Controller('commission-payouts/seller/payouts/:payoutId')
export class SellerPayoutOrdersController {
  readonly #logger = new Logger('SellerPayoutOrdersController');

  constructor(
    private readonly view: ViewOwnPayout,
    private readonly list: ListOwnPayoutOrders,
    private readonly exportOrders: ExportOwnPayoutOrders,
    private readonly statement: DownloadOwnPayoutStatement,
  ) {}

  @Get()
  @ApiOperation({
    summary: "One of the seller's payouts",
    description: `Needs ${SELLER_KEY}.`,
  })
  @refusals()
  @ApiOkResponse({ type: OwnPayoutDetailBody })
  async payout(
    @Call() context: CallContext,
    @Param('payoutId') payoutId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.view.execute(context, { payoutId });
    const msg = 'commission-payouts.view-own-payout-route';
    return answer(result, ownPayoutDetailBody, context, response, this.#logger, msg);
  }

  @Get('orders')
  @listRoute(SELLER_KEY)
  async orders(
    @Call() context: CallContext,
    @Param('payoutId') payoutId: string,
    @Query() query: QueryMap,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.list.execute(context, { ...numbersOf(query), payoutId });
    const msg = 'commission-payouts.list-own-payout-orders-route';
    return answer(result, payoutOrdersBody, context, response, this.#logger, msg);
  }

  @Get('orders/export')
  @exportRoute(SELLER_KEY)
  async ordersFile(
    @Call() context: CallContext,
    @Param('payoutId') payoutId: string,
    @Query() query: QueryMap,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportOrders.execute(context, { ...query, payoutId });
    const msg = 'commission-payouts.export-own-payout-orders-route';
    await sendExport(response, result, context, this.#logger, msg);
  }

  @Get('statement')
  @statementRoute(SELLER_KEY)
  async statementFile(
    @Call() context: CallContext,
    @Param('payoutId') payoutId: string,
    @Query() query: QueryMap,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.statement.execute(context, { ...query, payoutId });
    const msg = 'commission-payouts.download-own-payout-statement-route';
    await sendExport(response, result, context, this.#logger, msg);
  }
}
