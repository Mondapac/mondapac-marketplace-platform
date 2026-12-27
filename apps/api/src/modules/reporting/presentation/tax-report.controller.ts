import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import type { ExportTooLarge } from '../../../platform/list-export';
import type { TaxExportFailure } from '../application/tax-report-export-flow';
import { ExportOwnTax } from '../application/use-cases/export-own-tax.use-case';
import { ExportSellerTax } from '../application/use-cases/export-seller-tax.use-case';
import { ListSellerTax } from '../application/use-cases/list-seller-tax.use-case';
import { ViewTaxReport } from '../application/use-cases/view-tax-report.use-case';
import { TAX_PERIOD_IDS } from '../domain/tax-period';
import { DAILY_EXPORT_QUERY, sendExportFile } from './daily-export-response';
import {
  SellerTaxExportRequest,
  SellerTaxListBody,
  sellerTaxListBody,
  SellerTaxListRequest,
  TaxReportBody,
  taxReportBody,
} from './tax-report.dto';
import {
  parseOwnTaxExportQuery,
  parseSellerTaxExportRequest,
  parseSellerTaxListRequest,
  parseTaxReportQuery,
  type TaxFieldRefusal,
} from './tax-report.request';

const ERROR = { type: Object };

const ApiTaxReport = () =>
  applyDecorators(
    ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' }),
    ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' }),
    ApiForbiddenResponse({ ...ERROR, description: 'access.denied' }),
    ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' }),
  );
const ApiPeriod = () =>
  applyDecorators(
    ApiQuery({
      name: 'period',
      required: false,
      enum: [...TAX_PERIOD_IDS, 'custom'],
      description: 'Absent: the "Report period" of the Tax settings, up to today.',
    }),
    ApiQuery(DAILY_EXPORT_QUERY.from),
    ApiQuery(DAILY_EXPORT_QUERY.to),
  );
const ApiPosted = () =>
  applyDecorators(
    HttpCode(200),
    ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' }),
  );
const ApiNotReady = () =>
  ApiConflictResponse({
    ...ERROR,
    description: 'tax-report.not-ready: the page has no figure for the period either',
  });

function refusal(error: TaxExportFailure | ExportTooLarge): HttpException {
  switch (error.code) {
    case 'validation.failed':
      return invalid(error.fields);
    case 'tax-report.not-ready':
      return new HttpException({ statusCode: 409, code: error.code }, 409);
    case 'batch.too-large': {
      const { code, ...details } = error;
      return new HttpException({ statusCode: 413, code, details }, 413);
    }
    default: {
      const status = ACCESS_DENIED_STATUS[error.code];
      return new HttpException({ statusCode: status, code: error.code }, status);
    }
  }
}

const invalid = (fields: readonly TaxFieldRefusal[]) =>
  new HttpException({ statusCode: 400, code: 'validation.failed', details: { fields } }, 400);

/**
 * Analytics > Tax (tax section PR 2.3). `Cache-Control: no-store`. The sellers' list is a POST, so that a
 * store's name never sits in a URL; a log line holds codes only, never a figure or a search.
 */
@ApiTags('reporting')
@RoutePopulation('admin')
@ReadsSession()
@Controller('reporting/admin/tax-report')
export class TaxReportController {
  readonly #logger = new Logger('TaxReportController');

  constructor(
    private readonly report: ViewTaxReport,
    private readonly ownFile: ExportOwnTax,
    private readonly sellers: ListSellerTax,
    private readonly sellersFile: ExportSellerTax,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'What Mondapac owes of its own tax, and the totals of what the sellers owe of theirs',
    description:
      'Needs reporting.tax-report.view (protected); only a platform admin acting as themselves. The ' +
      'two parts are owed by different parties and are never added together. An estimate from the ' +
      'records of the platform, not a tax return: each document counts on its own day, and what has ' +
      'no tax on record is counted as missing, never as 0.',
  })
  @ApiPeriod()
  @ApiOkResponse({ type: TaxReportBody })
  @ApiTaxReport()
  async view(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TaxReportBody> {
    response.setHeader('Cache-Control', 'no-store');
    const input = this.checked(parseTaxReportQuery(query));
    const result = await this.report.execute(context, input);
    this.log(context, 'reporting.tax-report', result.ok ? 'ok' : result.error.code);
    if (!result.ok) throw refusal(result.error);
    return taxReportBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    summary: "Mondapac's own tax of a period, as a CSV or XLSX file",
    description:
      'Needs reporting.tax-report.view and reporting.tax-report.export. Every download is audited ' +
      '(range, format, row count; never a figure).',
  })
  @ApiPeriod()
  @ApiQuery(DAILY_EXPORT_QUERY.format)
  @ApiOkResponse({ description: 'mondapac-tax-<from>-<to>.csv or .xlsx, as an attachment' })
  @ApiNotReady()
  @ApiTaxReport()
  async exportOwn(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const input = this.checked(parseOwnTaxExportQuery(query));
    const result = await this.ownFile.execute(context, input);
    const msg = 'reporting.own-tax-export';
    if (!result.ok) {
      this.log(context, msg, result.error.code);
      throw refusal(result.error);
    }
    await sendExportFile(result.value, context, response, this.#logger, msg);
  }

  @Post('sellers/list')
  @ApiPosted()
  @ApiOperation({
    summary: 'The tax of each seller in a period, page by page',
    description:
      'Needs reporting.tax-report.view and reporting.tax-report-sellers.view (both protected). The ' +
      'tax saved on each order, by the seller’s own day; a refund counts on its own day.',
  })
  @ApiBody({ type: SellerTaxListRequest })
  @ApiOkResponse({ type: SellerTaxListBody })
  @ApiTaxReport()
  async listSellers(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerTaxListBody> {
    response.setHeader('Cache-Control', 'no-store');
    const input = this.checked(parseSellerTaxListRequest(body));
    const result = await this.sellers.execute(context, input);
    this.log(context, 'reporting.seller-tax', result.ok ? 'listed' : result.error.code);
    if (!result.ok) throw refusal(result.error);
    return sellerTaxListBody(result.value);
  }

  @Post('sellers/export')
  @ApiPosted()
  @ApiOperation({
    summary: 'The tax of each seller in a period, as a CSV or XLSX file',
    description:
      'The rows of the list, or those named in `ids`. Needs the keys of the list and ' +
      'reporting.tax-report.export. Every download is audited (range, format, row count).',
  })
  @ApiBody({ type: SellerTaxExportRequest })
  @ApiOkResponse({ description: 'seller-tax-<from>-<to>.csv or .xlsx, as an attachment' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  @ApiNotReady()
  @ApiTaxReport()
  async exportSellers(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const input = this.checked(parseSellerTaxExportRequest(body));
    const result = await this.sellersFile.execute(context, input);
    const msg = 'reporting.seller-tax-export';
    if (!result.ok) {
      this.log(context, msg, result.error.code);
      throw refusal(result.error);
    }
    await sendExportFile(result.value, context, response, this.#logger, msg);
  }

  private checked<T>(parsed: Result<T, readonly TaxFieldRefusal[]>): T {
    if (!parsed.ok) throw invalid(parsed.error);
    return parsed.value;
  }

  private log(context: CallContext, msg: string, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
