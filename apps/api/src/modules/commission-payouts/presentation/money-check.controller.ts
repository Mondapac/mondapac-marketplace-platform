import {
  applyDecorators,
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
import { EXPORT_FORMATS } from '../../../platform/list-export';
import { CloseMoneyDifference } from '../application/use-cases/close-money-difference.use-case';
import { ExportMoneyDifferences } from '../application/use-cases/export-money-differences.use-case';
import { ListMoneyDifferences } from '../application/use-cases/list-money-differences.use-case';
import { ViewMoneyChecks } from '../application/use-cases/view-money-checks.use-case';
import { ViewMoneyDifference } from '../application/use-cases/view-money-difference.use-case';
import {
  MONEY_DIFFERENCE_EXPORT_COLUMNS,
  MONEY_DIFFERENCE_SORT_KEYS,
  MONEY_DIFFERENCE_VIEWS,
} from '../domain/admin-money-check-list';
import { MONEY_CHECKS } from '../domain/money-check';
import { closedBody, refusal } from './http-answers';
import { numbersOf, sendExport } from './list-export-route';
import {
  CloseMoneyDifferenceRequest,
  MoneyChecksBody,
  moneyChecksBody,
  MoneyDifferenceClosedBody,
  moneyDifferenceClosedBody,
  MoneyDifferenceDetailBody,
  moneyDifferenceDetailBody,
  MoneyDifferenceListBody,
  moneyDifferenceListBody,
} from './money-check.dto';

const ERROR = { type: Object };
const ISO = 'An ISO instant (UTC or with an offset).';

/** The selector keys of the list, shared by the list and the export (OpenAPI only). */
const SelectorQueries = () =>
  applyDecorators(
    ApiQuery({ name: 'view', required: false, enum: MONEY_DIFFERENCE_VIEWS }),
    ApiQuery({ name: 'check', required: false, enum: MONEY_CHECKS }),
    ApiQuery({
      name: 'q',
      required: false,
      description:
        "An id, exact: of the difference, of what it is about, of the order, or Stripe's object.",
    }),
    ApiQuery({ name: 'search', required: false, description: 'Store name, 2 to 80 characters.' }),
    ApiQuery({ name: 'sellerId', required: false }),
    ApiQuery({ name: 'from', required: false, description: `Found at or after. ${ISO}` }),
    ApiQuery({ name: 'to', required: false, description: `Found before. ${ISO}` }),
    ApiQuery({ name: 'sort', required: false, enum: MONEY_DIFFERENCE_SORT_KEYS }),
    ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] }),
  );

const Refusals = () =>
  applyDecorators(
    ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' }),
    ApiForbiddenResponse({ ...ERROR, description: 'access.denied' }),
  );

/**
 * The admin page Money checks (accounting 1.4; docs/design/domain/commission-payouts.md 4.9b): what
 * each nightly check said, the differences, and closing one with a reason. Every answer is
 * `Cache-Control: no-store`.
 */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin/money-checks')
export class AdminMoneyChecksController {
  readonly #logger = new Logger('AdminMoneyChecksController');

  constructor(
    private readonly checks: ViewMoneyChecks,
    private readonly list: ListMoneyDifferences,
    private readonly exportDifferences: ExportMoneyDifferences,
    private readonly view: ViewMoneyDifference,
    private readonly close: CloseMoneyDifference,
  ) {}

  #log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  @Get()
  @ApiOperation({
    summary: 'What each money check said last (admin)',
    description:
      'Needs commission-payouts.money-check.view. One entry per check: whether last night has an ' +
      'answer, when it last had one, and how many differences are open.',
  })
  @ApiOkResponse({ type: MoneyChecksBody })
  @Refusals()
  async summary(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.checks.execute(context, {});
    this.#log(
      'commission-payouts.view-money-checks-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return moneyChecksBody(result.value);
  }

  @Get('differences')
  @ApiOperation({
    summary: 'The differences the money checks found (admin)',
    description:
      'Needs commission-payouts.money-check.view. A super list: a view (open by default), search, ' +
      'filters and sort, with the count of every view whatever the filter. cleared: both sides ' +
      'agree again. closed: an admin closed it. Page numbers (`page`, `pageSize`, 25 by default) ' +
      'answer the total; `cursor` or `limit` asks for Previous/Next, newest found first only.',
  })
  @SelectorQueries()
  @ApiQuery({ name: 'page', required: false, description: 'From 1.' })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'cursor', required: false, description: 'The `nextCursor` of the last page.' })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 100; default 25.' })
  @ApiOkResponse({ type: MoneyDifferenceListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @Refusals()
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'commission-payouts.search-unavailable' })
  async differences(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, numbersOf(query));
    this.#log(
      'commission-payouts.list-money-differences-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return moneyDifferenceListBody(result.value);
  }

  // Before `:differenceId`, so `export` is never read as an id.
  @Get('differences/export')
  @ApiOperation({
    summary: 'Export the differences of the list as a file (admin)',
    description:
      'Needs commission-payouts.money-check.view. `format` is csv (default) or xlsx. `columns` is ' +
      `the comma-separated optional columns (${MONEY_DIFFERENCE_EXPORT_COLUMNS.join(', ')}). ` +
      'The differences are `ids` (comma-separated, at most 200) or the selector keys of the list, ' +
      'at most 10,000 (more: batch.too-large with the total).',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @SelectorQueries()
  @ApiOkResponse({ description: 'money-differences-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @Refusals()
  @ApiNotFoundResponse({ ...ERROR, description: 'commission-payouts.money-difference-not-found' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'commission-payouts.search-unavailable' })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportDifferences.execute(context, { ...query });
    await sendExport(
      response,
      result,
      context,
      this.#logger,
      'commission-payouts.export-money-differences-route',
    );
  }

  @Get('differences/:differenceId')
  @ApiOperation({
    summary: 'One difference (admin)',
    description:
      'Needs commission-payouts.money-check.view. Both records, the payout holds it placed with ' +
      'the name of every held seller, and who closed it.',
  })
  @ApiParam({ name: 'differenceId', format: 'uuid' })
  @ApiOkResponse({ type: MoneyDifferenceDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @Refusals()
  @ApiNotFoundResponse({ ...ERROR, description: 'commission-payouts.money-difference-not-found' })
  async one(
    @Call() context: CallContext,
    @Param('differenceId') differenceId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { differenceId });
    this.#log(
      'commission-payouts.view-money-difference-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return moneyDifferenceDetailBody(result.value);
  }

  @Post('differences/:differenceId/close')
  @HttpCode(200)
  @RequiresStepUp('commission-payouts.money-check.close')
  @ApiOperation({
    summary: 'Close an open difference with a reason (admin)',
    description:
      'Needs commission-payouts.money-check.close (protected) and a fresh two-step proof for it ' +
      '(403 second-factor.required without one). It says that the cause is known: no book ' +
      'changes, no payout hold is released, and the same two figures are not told again. ' +
      'Audited with the reason.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiParam({ name: 'differenceId', format: 'uuid' })
  @ApiBody({ type: CloseMoneyDifferenceRequest })
  @ApiOkResponse({ type: MoneyDifferenceClosedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @Refusals()
  @ApiNotFoundResponse({ ...ERROR, description: 'commission-payouts.money-difference-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'commission-payouts.money-difference.not-open' })
  async closeOne(
    @Call() context: CallContext,
    @Param('differenceId') differenceId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['reason']);
    if (invalid !== null) throw invalid;
    const { reason } = requestBody as Record<string, unknown>;
    const result = await this.close.execute(context, { differenceId, reason });
    this.#log(
      'commission-payouts.close-money-difference-route',
      context,
      result.ok ? 'closed' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return moneyDifferenceClosedBody(result.value);
  }
}
