import {
  applyDecorators,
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
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  CreateMonthEnd,
  type CreateMonthEndFailure,
} from '../application/use-cases/create-month-end.use-case';
import {
  DownloadMonthEnd,
  type DownloadMonthEndFailure,
} from '../application/use-cases/download-month-end.use-case';
import { ListMonthEnds } from '../application/use-cases/list-month-ends.use-case';
import {
  ViewMonthEnd,
  type MonthEndViewFailure,
} from '../application/use-cases/view-month-end.use-case';
import { parseMonthEndMonth, type MonthEndMonth } from '../domain/month-end';
import {
  MonthEndCreatedBody,
  MonthEndDetailBody,
  monthEndDetailBody,
  MonthEndListBody,
  monthEndListBody,
} from './month-end.dto';

const ERROR = { type: Object };

const ApiMonthEnd = () =>
  applyDecorators(
    ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' }),
    ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' }),
    ApiForbiddenResponse({ ...ERROR, description: 'access.denied' }),
    ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' }),
  );
const ApiMonth = () => ApiParam({ name: 'month', example: '2026-11', description: 'YYYY-MM' });

type Failure = MonthEndViewFailure | CreateMonthEndFailure | DownloadMonthEndFailure;

const STATUS = {
  'month-end.not-found': 404,
  'month-end.not-open': 409,
  'month-end.just-made': 409,
  'month-end.purged': 410,
  'month-end.file-damaged': 409,
  'month-end.file-unavailable': 503,
} as const;

function refusal({ code }: Failure): HttpException {
  const statusCode =
    code in STATUS
      ? STATUS[code as keyof typeof STATUS]
      : ACCESS_DENIED_STATUS[code as keyof typeof ACCESS_DENIED_STATUS];
  return new HttpException({ statusCode, code }, statusCode);
}

const invalid = (path: string) =>
  new HttpException(
    {
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path, code: 'format' }] },
    },
    400,
  );

function monthOf(text: string): MonthEndMonth {
  const month = parseMonthEndMonth(text);
  if (month === null) throw invalid('month');
  return month;
}

/** A whole number of up to `digits` digits, without a sign or a leading 0. */
function numberOf(text: unknown, path: string, digits: number): number {
  if (typeof text !== 'string' || text.length > digits || !/^[1-9]\d*$/.test(text)) {
    throw invalid(path);
  }
  return Number(text);
}

/**
 * Accounting > Month end (accounting 3.2). `Cache-Control: no-store`; a log line holds codes and the month,
 * never a figure. The worker makes the packages: a request only asks for one.
 */
@ApiTags('reporting')
@RoutePopulation('admin')
@ReadsSession()
@Controller('reporting/admin/month-ends')
export class MonthEndController {
  readonly #logger = new Logger('MonthEndController');

  constructor(
    private readonly list: ListMonthEnds,
    private readonly detail: ViewMonthEnd,
    private readonly creation: CreateMonthEnd,
    private readonly file: DownloadMonthEnd,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The ended months of a year and the newest package of each',
    description:
      'Needs reporting.month-end.view (protected); only a platform admin acting as themselves. The ' +
      'months since the first paid order, at most 84 back.',
  })
  @ApiQuery({ name: 'year', required: false, description: 'Absent: the newest with a month' })
  @ApiOkResponse({ type: MonthEndListBody })
  @ApiMonthEnd()
  async months(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MonthEndListBody> {
    response.setHeader('Cache-Control', 'no-store');
    const { year, ...rest } = query;
    if (Object.keys(rest).length > 0) throw invalid('query');
    const result = await this.list.execute(context, {
      year: year === undefined ? null : numberOf(year, 'year', 4),
    });
    this.log(context, 'reporting.month-ends', result.ok ? 'ok' : result.error.code);
    if (!result.ok) throw refusal(result.error);
    return monthEndListBody(result.value);
  }

  @Get(':month')
  @ApiOperation({
    summary: 'One month: its versions, the figures of the newest and what changed in it',
    description: 'Needs reporting.month-end.view. A month that can have none answers 404.',
  })
  @ApiMonth()
  @ApiOkResponse({ type: MonthEndDetailBody })
  @ApiNotFoundResponse({ ...ERROR, description: 'month-end.not-found' })
  @ApiMonthEnd()
  async month(
    @Call() context: CallContext,
    @Param('month') text: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MonthEndDetailBody> {
    response.setHeader('Cache-Control', 'no-store');
    const month = monthOf(text);
    const result = await this.detail.execute(context, { month });
    this.log(context, 'reporting.month-end', result.ok ? 'ok' : result.error.code);
    if (!result.ok) throw refusal(result.error);
    return monthEndDetailBody(result.value);
  }

  @Post(':month/packages')
  @HttpCode(202)
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiOperation({
    summary: 'Asks for a package of an ended month; the worker makes it in a minute or two',
    description:
      'Needs reporting.month-end.view and reporting.month-end.create. Audited. No new version comes ' +
      'of it when nothing of the month changed. While one waits, a second request is that one.',
  })
  @ApiMonth()
  @ApiAcceptedResponse({ type: MonthEndCreatedBody })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'month-end.not-open: not ended yet, or more than 84 months ago; month-end.just-made: an admin got an answer less than 5 minutes ago',
  })
  @ApiMonthEnd()
  async create(
    @Call() context: CallContext,
    @Param('month') text: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MonthEndCreatedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const month = monthOf(text);
    const result = await this.creation.execute(context, { month });
    this.log(context, 'reporting.month-end-create', result.ok ? 'asked' : result.error.code);
    if (!result.ok) throw refusal(result.error);
    return { created: result.value.created };
  }

  @Get(':month/packages/:version/file')
  @ApiOperation({
    summary: 'The files of one version, as a zip of CSV files and one XLSX workbook',
    description:
      'Needs reporting.month-end.view and reporting.month-end.download. Every download is audited ' +
      'before it leaves (month and version; never a figure).',
  })
  @ApiMonth()
  @ApiParam({ name: 'version', example: '1' })
  @ApiOkResponse({ description: 'mondapac-month-end-<market>-<month>-v<version>.zip' })
  @ApiNotFoundResponse({ ...ERROR, description: 'month-end.not-found' })
  @ApiGoneResponse({ ...ERROR, description: 'month-end.purged: the time to keep it is over' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'month-end.file-damaged: gone, or not the file that was written',
  })
  @ApiMonthEnd()
  async download(
    @Call() context: CallContext,
    @Param('month') text: string,
    @Param('version') asked: string,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const input = { month: monthOf(text), version: numberOf(asked, 'version', 6) };
    const result = await this.file.execute(context, input);
    this.log(context, 'reporting.month-end-download', result.ok ? 'ok' : result.error.code);
    if (!result.ok) throw refusal(result.error);
    const { fileName, bytes } = result.value;
    response.status(200);
    response.setHeader('Content-Type', 'application/zip');
    response.setHeader('Content-Length', bytes.length);
    response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.end(bytes);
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
