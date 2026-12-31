import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import type { ConnectedAccountDetail } from '../application/use-cases/admin-view-connected-account.use-case';
import { ReportPayoutAccountChangeForSeller } from '../application/use-cases/report-payout-account-change-for-seller.use-case';
import {
  ResolvePayoutAccountReport,
  type AdminReportFailure,
} from '../application/use-cases/resolve-payout-account-change-report.use-case';
import {
  ConnectedAccountDetailBody,
  ResolvePayoutReportRequest,
  connectedAccountDetailBody,
} from './payout-account.dto';

const ERROR = { type: Object };

/** The HTTP status of each refusal of the two routes. */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'payments.payout-account.change-not-found': 404,
  'payments.connected-account.not-found': 404,
  'payments.payout-account.report-not-withdrawn': 409,
  'payments.payout-account.report-settled': 409,
  'payments.payout-account.already-reported': 409,
  'payments.payout-account.not-closed': 409,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  ...ACCESS_DENIED_STATUS,
});

/**
 * An admin's two steps on a "this wasn't me" about a seller's payout account (condition HP-2): report it
 * for an owner who cannot use the panel, and settle it. The controller authenticates only; the use cases
 * check the keys and spend the two-step code. No Stripe id or bank detail is answered.
 */
@ApiTags('payments')
@RoutePopulation('admin')
@ReadsSession()
@Controller('payments/admin/connected-accounts/:sellerId/changes/:changeId')
export class AdminPayoutReportsController {
  readonly #logger = new Logger('AdminPayoutReportsController');

  constructor(
    private readonly reporter: ReportPayoutAccountChangeForSeller,
    private readonly resolver: ResolvePayoutAccountReport,
  ) {}

  @Post('report')
  @HttpCode(200)
  @ApiOperation({
    summary: "Report a seller's payout account change for its owner (admin)",
    description:
      'Needs payments.connected-account.view, payments.payout-account-report.manage and a two-step ' +
      'code given for this change (403 second-factor.required without one, details.subject names it). ' +
      'For an owner who cannot use the seller panel. The panel cannot take this report back.',
  })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiParam({ name: 'changeId', format: 'uuid' })
  @ApiOkResponse({ type: ConnectedAccountDetailBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or second-factor.required' })
  @ApiNotFoundResponse({ ...ERROR, description: 'payments.payout-account.change-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'payments.payout-account.already-reported: support reported it, and it is settled',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async report(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Param('changeId') changeId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConnectedAccountDetailBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.reporter.execute(context, { sellerId, changeId });
    return this.answer('payments.report-payout-account-change-for-seller-route', context, result);
  }

  @Post('resolve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Settle a "this wasn\'t me" about a payout account change (admin)',
    description:
      'Needs payments.connected-account.view, payments.payout-account-report.manage and a two-step ' +
      'code given for this change and this resolution. The hold on the payouts is released in Payouts.',
  })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiParam({ name: 'changeId', format: 'uuid' })
  @ApiBody({ type: ResolvePayoutReportRequest })
  @ApiOkResponse({ type: ConnectedAccountDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or second-factor.required' })
  @ApiNotFoundResponse({ ...ERROR, description: 'payments.payout-account.change-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'payments.payout-account.report-not-withdrawn, .not-closed or .report-settled: nothing changed',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async resolve(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Param('changeId') changeId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConnectedAccountDetailBody> {
    response.setHeader('Cache-Control', 'no-store');
    const given = typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {};
    const resolution =
      Object.keys(given).length === 1 ? (given as { resolution?: unknown }).resolution : undefined;
    const result = await this.resolver.execute(context, { sellerId, changeId, resolution });
    return this.answer('payments.resolve-payout-account-change-report-route', context, result);
  }

  /** The account, or the refusal as an HTTP error; the log line names the outcome only. */
  private answer(
    msg: string,
    context: CallContext,
    result: Result<ConnectedAccountDetail, AdminReportFailure>,
  ): ConnectedAccountDetailBody {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (result.ok) return connectedAccountDetailBody(result.value);
    const { error } = result;
    const status = STATUS[error.code];
    if (status === undefined) throw new HttpException({ statusCode: 500, code: 'internal' }, 500);
    const details =
      'fields' in error
        ? { fields: error.fields }
        : 'actionKey' in error
          ? { actionKey: error.actionKey, subject: error.subject }
          : undefined;
    throw new HttpException(
      { statusCode: status, code: error.code, ...(details === undefined ? {} : { details }) },
      status,
    );
  }
}
