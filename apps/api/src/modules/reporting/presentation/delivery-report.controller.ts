import { Controller, Get, HttpException, Logger, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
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
import { ExportDeliveryReport } from '../application/use-cases/export-delivery-report.use-case';
import { ViewDeliveryReport } from '../application/use-cases/view-delivery-report.use-case';
import { DELIVERY_BREAKDOWNS } from '../domain/delivery-report-export';
import { parsePeriodQuery } from '../domain/period';
import { DAILY_EXPORT_QUERY, sendDailyExport } from './daily-export-response';
import { DeliveryReportBody, deliveryReportBody } from './delivery-report.dto';

const ERROR = { type: Object };

const refused = (fields: readonly { readonly path: string; readonly code: string }[]) =>
  new HttpException({ statusCode: 400, code: 'validation.failed', details: { fields } }, 400);

/**
 * The delivery cost report (PR 1.4) and its file. `Cache-Control: no-store`. Logs codes and ids of
 * the request only, never a figure.
 */
@ApiTags('reporting')
@RoutePopulation('admin')
@ReadsSession()
@Controller('reporting/admin/delivery-report')
export class DeliveryReportController {
  readonly #logger = new Logger('DeliveryReportController');

  constructor(
    private readonly report: ViewDeliveryReport,
    private readonly exportReport: ExportDeliveryReport,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'What courier deliveries brought in and cost over a period',
    description:
      'Needs reporting.delivery-report.view (protected; the Viewer role does not hold it); only a ' +
      'platform admin acting as themselves. A delivery counts on the Market day (never UTC) its ' +
      'order was paid, and a later refund, fee or change of courier counts there too, so past days ' +
      'can change. Only deliveries whose cost can be told are in the amounts; the others are ' +
      'counted in `notInResult`. Costs are estimates from the courier quote or booked price, and ' +
      'the result is a gross margin before tax. The period is a preset (default 30d) or a custom ' +
      "range of at most 13 calendar months that ends by the Market's today, against as many days " +
      'just before it. Money is a decimal string of minor units, tax included.',
  })
  @ApiQuery(DAILY_EXPORT_QUERY.period)
  @ApiQuery(DAILY_EXPORT_QUERY.from)
  @ApiQuery(DAILY_EXPORT_QUERY.to)
  @ApiOkResponse({ type: DeliveryReportBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description:
      'validation.failed (details.fields: period, from, to with enum, required, format, after-to, too-long, future; unknown-field)',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async view(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DeliveryReportBody> {
    response.setHeader('Cache-Control', 'no-store');
    const { period, from, to, ...rest } = query;
    const parsed = parsePeriodQuery({ period, from, to }, '30d');
    const unknown = Object.keys(rest)
      .sort()
      .slice(0, 10)
      .map((key) => ({ path: key.slice(0, 64), code: 'unknown-field' }));
    if (!parsed.ok) throw refused([...parsed.error, ...unknown]);
    if (unknown.length > 0) throw refused(unknown);
    const result = await this.report.execute(context, { period: parsed.value });
    this.#logger.log({
      msg: 'reporting.delivery-report',
      outcome: result.ok ? 'ok' : result.error.code,
      period: typeof parsed.value === 'string' ? parsed.value : 'custom',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (result.ok) return deliveryReportBody(result.value);
    if (result.error.code === 'validation.failed') throw refused(result.error.fields);
    const status = ACCESS_DENIED_STATUS[result.error.code];
    throw new HttpException({ statusCode: status, code: result.error.code }, status);
  }

  @Get('export')
  @ApiOperation({
    summary: 'The delivery cost report of a period, as a CSV or XLSX file',
    description:
      'Needs reporting.delivery-report.view and reporting.marketplace-report.export; only a ' +
      'platform admin acting as themselves. One row per Market day, courier, state, delivery ' +
      'method or store (every store, with its name), the highest courier cost first except by ' +
      'day. Money is minor units, tax included, with the currency in its own column; the ' +
      'deliveries left out of the amounts have their own columns. The period is that of the ' +
      'report. Every download is audited (range, breakdown, format, row count; never a figure). ' +
      'The file streams as an attachment (delivery-costs-by-<breakdown>-<from>-<to>.csv).',
  })
  @ApiQuery({
    name: 'breakdown',
    required: false,
    enum: DELIVERY_BREAKDOWNS,
    description: 'What a row is; default day.',
  })
  @ApiQuery(DAILY_EXPORT_QUERY.period)
  @ApiQuery(DAILY_EXPORT_QUERY.from)
  @ApiQuery(DAILY_EXPORT_QUERY.to)
  @ApiQuery(DAILY_EXPORT_QUERY.format)
  @ApiOkResponse({ description: 'text/csv; charset=utf-8, or an XLSX file, as an attachment' })
  @ApiBadRequestResponse({
    ...ERROR,
    description:
      'validation.failed (details.fields: breakdown; period, from, to; format; unknown-field)',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportReport.execute(context, { ...query });
    await sendDailyExport(
      result,
      context,
      response,
      this.#logger,
      'reporting.delivery-report-export',
    );
  }
}
