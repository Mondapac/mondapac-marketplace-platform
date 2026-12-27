import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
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
import { EXPORT_FORMATS } from '../../../platform/list-export';
import { ExportHeldMoney } from '../application/use-cases/export-held-money.use-case';
import { ListHeldMoney } from '../application/use-cases/list-held-money.use-case';
import {
  BLOCKED_REASONS,
  HELD_EXPORT_COLUMNS,
  HELD_SCOPES,
  HELD_SORT_KEYS,
  HELD_VIEWS,
} from '../domain/held-money';
import { HOLD_REASONS } from '../domain/payout-hold';
import { HeldMoneyPageBody, heldMoneyPageBody } from './held-money.dto';
import { refusal } from './http-answers';
import { numbersOf, sendExport } from './list-export-route';

const ERROR = { type: Object };

/**
 * The admin Held money list (accounting PR 2.2): everything that stops money on its way to a
 * seller. Read only; a hold is released, and a seller reminded, by their own routes. Every answer
 * is `Cache-Control: no-store`.
 */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin/held-money')
export class AdminHeldMoneyController {
  readonly #logger = new Logger('AdminHeldMoneyController');

  constructor(
    private readonly list: ListHeldMoney,
    private readonly exporter: ExportHeldMoney,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The money that is held or blocked on its way to a seller (admin)',
    description:
      'Needs commission-payouts.settlement.view; refused in a Login-as-Seller session. A row is ' +
      'an active payout hold (over a whole seller or one seller order) or a seller the last ' +
      'payout run could not pay. Amounts are worked out from the ledger; the money of one order ' +
      'is counted in one row. `q` is a seller id, an order reference (needs ' +
      'ordering.order.view) or part of a store name. `from` and `to` are ISO instants on `since`; ' +
      'minAmount and maxAmount are minor units, both included. Sorted by `since`, oldest first, ' +
      'unless asked otherwise. A row names `release` when the caller may end that hold by hand.',
  })
  @ApiQuery({ name: 'view', required: false, enum: HELD_VIEWS })
  @ApiQuery({ name: 'q', required: false, description: '2 to 80 characters.' })
  @ApiQuery({ name: 'sellerId', required: false })
  @ApiQuery({ name: 'reason', required: false, enum: [...HOLD_REASONS, ...BLOCKED_REASONS] })
  @ApiQuery({ name: 'scope', required: false, enum: HELD_SCOPES })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'minAmount', required: false })
  @ApiQuery({ name: 'maxAmount', required: false })
  @ApiQuery({ name: 'sort', required: false, enum: HELD_SORT_KEYS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    type: Number,
    description: '1 to 100, default 25.',
  })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: HeldMoneyPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description:
      'access.unavailable, commission-payouts.terms-unavailable or ' +
      'commission-payouts.search-unavailable (the search could not be read)',
  })
  async heldMoney(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<HeldMoneyPageBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, numbersOf(query));
    this.#logger.log({
      msg: 'commission-payouts.list-held-money-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return heldMoneyPageBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    summary: 'The Held money list as a CSV or XLSX file (admin)',
    description:
      'Needs commission-payouts.settlement.view. `ids` (row keys, at most 200) writes those rows; ' +
      "without it, the list's selector and sort, at most 10,000 rows. `columns` is the " +
      `comma-separated optional columns (${HELD_EXPORT_COLUMNS.join(', ')}). Audited (counts only).`,
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiOkResponse({ description: 'held-money-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'commission-payouts.held-money-row-not-found' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'commission-payouts.terms-unavailable or commission-payouts.search-unavailable',
  })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exporter.execute(context, { ...query });
    await sendExport(
      response,
      result,
      context,
      this.#logger,
      'commission-payouts.export-held-money-route',
    );
  }
}
