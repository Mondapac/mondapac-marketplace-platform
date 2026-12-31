import {
  Controller,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import type { Result } from '@mondapac/shared-kernel';
import type { ExportFile } from '../../../platform/list-export';
import { AdminExportConnectedAccounts } from '../application/use-cases/admin-export-connected-accounts.use-case';
import { AdminListConnectedAccounts } from '../application/use-cases/admin-list-connected-accounts.use-case';
import { AdminViewConnectedAccount } from '../application/use-cases/admin-view-connected-account.use-case';
import { CheckConnectedAccount } from '../application/use-cases/check-connected-account.use-case';
import { CloseConnectedAccount } from '../application/use-cases/close-connected-account.use-case';
import { RemindPayoutAccount } from '../application/use-cases/remind-payout-account.use-case';
import { ACCOUNT_STATUSES } from '../domain/connected-account';
import {
  ACCOUNT_EXPORT_COLUMNS,
  ACCOUNT_REQUIREMENT_FILTERS,
  ACCOUNT_SORT_KEYS,
  ACCOUNT_WAITING_FILTERS,
} from '../domain/connected-account-list';
import { writeChunks } from './write-chunks';
import {
  ConnectedAccountCheckBody,
  ConnectedAccountDetailBody,
  ConnectedAccountPageBody,
  PayoutAccountReminderBody,
  connectedAccountDetailBody,
  connectedAccountPageBody,
} from './payout-account.dto';

const ERROR = { type: Object };

/** The paging numbers of a list query as numbers (the query string carries text). */
function numbersOf(query: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (typeof value === 'string' && /^[0-9]{1,6}$/.test(value)) out[key] = Number(value);
  }
  return out;
}

/** The HTTP status of each refusal of the admin connected-account routes. */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'payments.connected-account.not-found': 404,
  'batch.too-large': 413,
  'payments.search-unavailable': 503,
  'payments.connected-account.not-started': 409,
  'payments.connected-account.already-closed': 409,
  'payments.connected-account.balance-remaining': 409,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'payments.reminder.seller-not-found': 404,
  'payments.reminder.not-needed': 409,
  'payment.provider-unavailable': 503,
  'request.throttled': 429,
  ...ACCESS_DENIED_STATUS,
});

/**
 * The admin's view of the Market's seller connected accounts: state, the bank-change waiting period
 * and the kind and time of each change, with "Check now" and "Remind" (accounting 2.2). The
 * controller authenticates only; each use case's gate needs `payments.connected-account.view`, the
 * two actions also `payments.connected-account.follow-up`; "Close" (condition HP-3) needs
 * `payments.connected-account.close` and a two-step code. No Stripe id, bank detail or
 * requirement content is ever answered. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('payments')
@RoutePopulation('admin')
@ReadsSession()
@Controller('payments/admin/connected-accounts')
export class AdminConnectedAccountsController {
  readonly #logger = new Logger('AdminConnectedAccountsController');

  constructor(
    private readonly list: AdminListConnectedAccounts,
    private readonly view: AdminViewConnectedAccount,
    private readonly exporter: AdminExportConnectedAccounts,
    private readonly checker: CheckConnectedAccount,
    private readonly reminder: RemindPayoutAccount,
    private readonly closer: CloseConnectedAccount,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The Market's seller connected accounts (admin Seller accounts list)",
    description:
      'Needs payments.connected-account.view. Page numbers with a total and the status counts ' +
      '(`paging=pages`, default) or Previous/Next (`paging=prev-next`); `cursor` answers the ' +
      'older card ("Show more", newest created first, 25 rows). No Stripe id, bank detail or ' +
      'requirement content.',
  })
  @ApiQuery({ name: 'status', required: false, enum: [...ACCOUNT_STATUSES] })
  @ApiQuery({ name: 'ready', required: false, enum: ['yes', 'no'] })
  @ApiQuery({ name: 'requirements', required: false, enum: [...ACCOUNT_REQUIREMENT_FILTERS] })
  @ApiQuery({ name: 'waiting', required: false, enum: [...ACCOUNT_WAITING_FILTERS] })
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'A seller id (exact) or part of a store name (2 to 80 characters).',
  })
  @ApiQuery({ name: 'from', required: false, description: 'Created at or after (ISO instant).' })
  @ApiQuery({ name: 'to', required: false, description: 'Created before (ISO instant).' })
  @ApiQuery({ name: 'sort', required: false, enum: [...ACCOUNT_SORT_KEYS] })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    type: Number,
    description: '1 to 100, default 25.',
  })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({
    name: 'cursor',
    required: false,
    description: 'The `nextCursor` of the previous page (the older card).',
  })
  @ApiOkResponse({ type: ConnectedAccountPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable, or payments.search-unavailable (the store search failed)',
  })
  async accounts(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConnectedAccountPageBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, numbersOf(query));
    this.log('payments.admin-list-connected-accounts-route', context, result);
    if (!result.ok) throw this.refusal(result.error, context);
    return connectedAccountPageBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    summary: 'The Seller accounts list as a CSV or XLSX file (admin)',
    description:
      'Needs payments.connected-account.view. `ids` (seller ids, at most 200) writes those rows ' +
      "in that order; without it, the list's selector and sort, at most 10,000 rows (413 " +
      'batch.too-large with the total above that).',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({
    name: 'columns',
    required: false,
    description: `Extra columns, comma-separated: ${ACCOUNT_EXPORT_COLUMNS.join(', ')}.`,
  })
  @ApiQuery({ name: 'ids', required: false, description: 'Comma-separated seller ids.' })
  @ApiOkResponse({ description: 'The file, as an attachment.' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'payments.connected-account.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async export(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exporter.execute(context, query);
    await this.send(response, result, context);
  }

  @Get(':sellerId')
  @ApiOperation({
    summary: "One seller's connected account (admin)",
    description: 'Needs payments.connected-account.view.',
  })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiOkResponse({ type: ConnectedAccountDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'payments.connected-account.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async account(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConnectedAccountDetailBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { sellerId });
    this.log('payments.admin-view-connected-account-route', context, result);
    if (!result.ok) throw this.refusal(result.error, context);
    return connectedAccountDetailBody(result.value);
  }

  @Post(':sellerId/check')
  @HttpCode(200)
  @ApiOperation({
    summary: "Read one seller's connected account from Stripe now (admin)",
    description:
      'Needs payments.connected-account.view and payments.connected-account.follow-up. A read of ' +
      'the last 30 seconds is answered as it is. A changed bank account found here starts the same ' +
      'waiting period as one Stripe reports. At most 60 an hour for one admin, 20 for one seller.',
  })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiOkResponse({ type: ConnectedAccountCheckBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiConflictResponse({ ...ERROR, description: 'payments.connected-account.not-started' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable, or payment.provider-unavailable (nothing was changed)',
  })
  async check(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConnectedAccountCheckBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.checker.execute(context, { sellerId });
    this.log('payments.check-connected-account-route', context, result);
    if (!result.ok) {
      if (result.error.code === 'request.throttled') {
        response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
      }
      throw this.refusal(result.error, context);
    }
    const { outcome, bankCompared, account } = result.value;
    return { outcome, bankCompared, account: connectedAccountDetailBody(account) };
  }

  @Post(':sellerId/close')
  @HttpCode(200)
  @ApiOperation({
    summary: "Close one seller's connected account at Stripe, for good (admin)",
    description:
      'Needs payments.connected-account.view, payments.connected-account.close and a two-step code ' +
      'given for this seller (403 second-factor.required without one, details.subject names it). ' +
      'Stripe closes only an account without money in it. The Seller Owner can then connect a new one.',
  })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiOkResponse({ type: ConnectedAccountDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or second-factor.required' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'payments.connected-account.not-started, .already-closed or .balance-remaining: nothing changed',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description:
      'access.unavailable, or payment.provider-unavailable (Stripe gave no clear answer)',
  })
  async close(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConnectedAccountDetailBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.closer.execute(context, { sellerId });
    this.log('payments.close-connected-account-route', context, result);
    if (!result.ok) throw this.refusal(result.error, context);
    return connectedAccountDetailBody(result.value);
  }

  @Post(':sellerId/remind')
  @HttpCode(200)
  @ApiOperation({
    summary: "Ask for a reminder to the seller's Owner to finish the payout account (admin)",
    description:
      'Needs payments.connected-account.view and payments.connected-account.follow-up. At most one ' +
      'per seller and day (in the time zone of the Market), and only while the seller has ' +
      'something to do. At most 30 an hour for one admin.',
  })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiOkResponse({ type: PayoutAccountReminderBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'payments.reminder.seller-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'payments.reminder.not-needed (details.reason: reminded-today, in-review, rejected, ' +
      'cooling-off, ready or seller-inactive)',
  })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async remind(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PayoutAccountReminderBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.reminder.execute(context, { sellerId });
    this.log('payments.remind-payout-account-route', context, result);
    if (!result.ok) {
      if (result.error.code === 'request.throttled') {
        response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
      }
      throw this.refusal(result.error, context);
    }
    return result.value;
  }

  /**
   * The refusal as JSON, or the file as an attachment streamed in chunks (no-store, nosniff). A
   * stream that fails after the status line ends the connection.
   */
  private async send(
    response: Response,
    result: Result<
      ExportFile,
      { code: string; fields?: readonly unknown[]; max?: number; total?: number }
    >,
    context: CallContext,
  ): Promise<void> {
    const msg = 'payments.admin-export-connected-accounts-route';
    this.log(msg, context, result);
    if (!result.ok) {
      const error = this.refusal(result.error, context);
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
      await writeChunks(response, chunks);
    } catch {
      this.#logger.warn({
        msg,
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  private log(
    msg: string,
    context: CallContext,
    result: { ok: true } | { ok: false; error: { code: string } },
  ): void {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  private refusal(
    error: {
      code: string;
      fields?: readonly unknown[];
      max?: number;
      total?: number;
      reason?: string;
      retryAfterSeconds?: number;
      actionKey?: string;
      subject?: string;
    },
    context: CallContext,
  ): HttpException {
    const status = STATUS[error.code];
    if (status === undefined) {
      this.#logger.error({
        msg: 'payments.unmapped-refusal',
        code: error.code,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return new HttpException({ statusCode: 500, code: 'internal' }, 500);
    }
    return new HttpException(
      {
        statusCode: status,
        code: error.code,
        ...(error.fields === undefined ? {} : { details: { fields: error.fields } }),
        ...(error.actionKey === undefined
          ? {}
          : { details: { actionKey: error.actionKey, subject: error.subject } }),
        ...(error.reason === undefined ? {} : { details: { reason: error.reason } }),
        ...(error.retryAfterSeconds === undefined
          ? {}
          : { details: { retryAfterSeconds: error.retryAfterSeconds } }),
        ...(error.code === 'batch.too-large'
          ? {
              details: {
                max: error.max,
                ...(error.total === undefined ? {} : { total: error.total }),
              },
            }
          : {}),
      },
      status,
    );
  }
}
