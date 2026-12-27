import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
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
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { RequiresStepUp } from '../../../platform/authz';
import { ViewOwnLedger } from '../application/use-cases/view-own-ledger.use-case';
import { ExportMarketLedger } from '../application/use-cases/export-market-ledger.use-case';
import { ViewMarketLedger } from '../application/use-cases/view-market-ledger.use-case';
import { ViewSellerLedger } from '../application/use-cases/view-seller-ledger.use-case';
import { ExportSellerLedger } from '../application/use-cases/export-seller-ledger.use-case';
import { EXPORT_FORMATS } from '../../../platform/list-export';
import { LEDGER_EXPORT_COLUMNS } from '../domain/seller-page-lists';
import { numbersOf, sendExport } from './list-export-route';
import {
  LedgerBody,
  MarketLedgerListBody,
  marketLedgerListBody,
  SellerLedgerListBody,
  sellerLedgerListBody,
  ledgerBody,
} from './commission-payouts.dto';
import { closedBody, parseLimit, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const CURSOR = {
  name: 'cursor',
  required: false,
  description: 'The `nextCursor` of the last page.',
};
const LIMIT = { name: 'limit', required: false, description: '1 to 100; default 50.' };

function logRoute(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * A seller's ledger, for admins. Thin adapters: each use case does
 * its work behind its gate. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin/sellers/:sellerId')
export class AdminCommissionController {
  readonly #logger = new Logger('AdminCommissionController');

  constructor(
    private readonly viewLedger: ViewSellerLedger,
    private readonly exportSellerLedger: ExportSellerLedger,
  ) {}

  @Get('ledger')
  @ApiOperation({
    summary: "A seller's ledger and balance (admin)",
    description:
      'Needs commission-payouts.settlement.view. The compact super list of the seller page ' +
      '(list 27). Filters: kind, side (credit or debit), q (an order or seller order id, exact), ' +
      'from and to (ISO instants on the recorded time), minAmount and maxAmount (minor units). ' +
      'Page numbers: page, pageSize (default 25, at most 100; page x pageSize at most 1,000,000), ' +
      'sort (recorded, occurred, amount) and direction. Previous/Next: limit (default 50) and ' +
      'cursor, newest recorded first, with no page, pageSize, sort or direction. The totals ' +
      'cover every row of the seller, whatever the filter.',
  })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiQuery(CURSOR)
  @ApiQuery(LIMIT)
  @ApiOkResponse({ type: SellerLedgerListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'commission-payouts.rate-unavailable' })
  async ledger(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewLedger.execute(context, { ...numbersOf(query), sellerId });
    logRoute(
      this.#logger,
      'commission-payouts.view-seller-ledger-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerLedgerListBody(result.value);
  }

  @Get('ledger/export')
  @ApiOperation({
    summary: "Export a seller's ledger rows as a file (admin)",
    description:
      'Needs commission-payouts.settlement.view. `format` is csv (default) or xlsx. `columns` ' +
      `is the comma-separated optional columns in the order shown (${LEDGER_EXPORT_COLUMNS.join(', ')}); ` +
      'recorded, kind, direction, amount, currency, order id and seller order id are always ' +
      'there; amounts are decimals of the currency. The rows are `ids` (at most 200; an id that ' +
      'is not a row of this seller refuses the whole file) or the filter keys of the list with ' +
      'sort and direction, at most 10,000 (more: batch.too-large with the total). CSV: a text ' +
      'cell that starts with = + - @ gets a leading quote. XLSX: every cell is a string value.',
  })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiOkResponse({ description: 'seller-ledger-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'commission-payouts.ledger-entry-not-found' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  async exportLedger(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportSellerLedger.execute(context, { ...query, sellerId });
    await sendExport(
      response,
      result,
      context,
      this.#logger,
      'commission-payouts.export-seller-ledger-route',
    );
  }
}

/** The ledger rows of every seller of the Market (accounting plan 2.3). Two reads, no change. */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin/ledger')
export class AdminLedgerController {
  readonly #logger = new Logger('AdminLedgerController');

  constructor(
    private readonly view: ViewMarketLedger,
    private readonly exportRows: ExportMarketLedger,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The ledger rows of every seller (admin)',
    description:
      'Needs commission-payouts.settlement.view. Filters: kind, side (credit or debit), sellerId, ' +
      'search (a part of the store name, 2 to 80 characters), q (an order or seller order id, ' +
      'exact, or an order reference, which needs ordering.order.view; the reference of a seller part ' +
      'finds the whole order), from and to (ISO instants ' +
      'on the recorded time), minAmount and maxAmount (minor units). The list is bounded with ' +
      'from and to at most 31 days apart, sellerId or q. Bounded: page numbers with a total ' +
      '(page, pageSize, default 25, at most 100; page x pageSize at most 1,000,000), sort ' +
      '(recorded, occurred, amount) and direction, or Previous/Next. Not bounded: Previous/Next ' +
      'only (limit, default 50, and cursor), newest recorded first, and kind, search and the ' +
      'amounts are refused (needs-bound).',
  })
  @ApiQuery(CURSOR)
  @ApiQuery(LIMIT)
  @ApiOkResponse({ type: MarketLedgerListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'commission-payouts.search-unavailable' })
  async list(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, numbersOf(query));
    logRoute(
      this.#logger,
      'commission-payouts.view-market-ledger-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return marketLedgerListBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export ledger rows of any sellers as a file (admin)',
    description:
      'Needs commission-payouts.settlement.view. `format` is csv (default) or xlsx. `columns` ' +
      `is the comma-separated optional columns in the order shown (${LEDGER_EXPORT_COLUMNS.join(', ')}); ` +
      'recorded, kind, direction, amount, currency, seller, order reference and the ids are ' +
      'always there; amounts are decimals of the currency. The rows are `ids` (at most 200; an ' +
      'id that is not a ledger row of the Market refuses the whole file) or the filter keys of ' +
      'the list, with its rules, at most 10,000 (more: batch.too-large, without a total). CSV: a ' +
      'text cell that starts with = + - @ gets a leading quote. XLSX: every cell is a string value.',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiOkResponse({ description: 'ledger-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'commission-payouts.ledger-entry-not-found' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'commission-payouts.search-unavailable' })
  async exportLedger(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportRows.execute(context, { ...query });
    await sendExport(
      response,
      result,
      context,
      this.#logger,
      'commission-payouts.export-market-ledger-route',
    );
  }
}

/** The signed-in seller's own ledger: what it sold, the commission taken and the balance. */
@ApiTags('commission-payouts')
@RoutePopulation('seller')
@ReadsSession()
@Controller('commission-payouts/seller/ledger')
export class SellerLedgerController {
  readonly #logger = new Logger('SellerLedgerController');

  constructor(private readonly view: ViewOwnLedger) {}

  @Get()
  @ApiOperation({
    summary: "The seller's own ledger and balance",
    description: 'Needs commission-payouts.earnings.view. Newest rows first.',
  })
  @ApiQuery(CURSOR)
  @ApiQuery(LIMIT)
  @ApiOkResponse({ type: LedgerBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'commission-payouts.rate-unavailable' })
  async own(
    @Call() context: CallContext,
    @Query('cursor') cursor: unknown,
    @Query('limit') limit: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { cursor, limit: parseLimit(limit) });
    logRoute(
      this.#logger,
      'commission-payouts.view-own-ledger-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return ledgerBody(result.value);
  }
}
