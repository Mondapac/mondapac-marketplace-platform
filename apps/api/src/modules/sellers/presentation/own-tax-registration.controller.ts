import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  OwnTaxRegistrationRead,
  type OwnTaxReportView,
} from '../application/use-cases/own-tax-registration-read.use-case';
import { OwnTaxReportCreate } from '../application/use-cases/own-tax-report-create.use-case';
import { OwnTaxReportWithdraw } from '../application/use-cases/own-tax-report-withdraw.use-case';
import { TAX_STANDING_STATES } from '../domain/tax-registration-standing';
import { TAX_REPORT_REFUSALS, TAX_REPORT_STATUSES } from '../domain/tax-report';
import { SellersErrorBody } from './my-file.dto';
import { requireJson, taxReportRefusal } from './tax-report.answer';

const ERROR = { type: SellersErrorBody } as const;
const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const INSTANT = { type: String, format: 'date-time' } as const;
const DATE = { type: String, format: 'date' } as const;

export class OwnTaxAnswerBody {
  @ApiProperty() registered!: boolean;
  @ApiProperty({ ...DATE, description: 'The local date it counts from, in `zone`.' }) from!: string;
  @ApiProperty({ enum: TAX_STANDING_STATES }) state!: string;
  @ApiProperty({ ...INSTANT, nullable: true, description: 'Set when `state` is `differs`.' })
  settleBy!: string | null;
}

export class OwnTaxReportBody {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'The version to send back to withdraw it.' }) version!: number;
  @ApiProperty() registered!: boolean;
  @ApiProperty({ ...DATE, nullable: true }) effectiveFrom!: string | null;
  @ApiProperty(INSTANT) createdAt!: string;
  @ApiProperty({ enum: TAX_REPORT_STATUSES }) status!: string;
  @ApiProperty({ enum: TAX_REPORT_REFUSALS, nullable: true, type: String })
  refusal!: string | null;
  @ApiProperty({ ...INSTANT, nullable: true }) closedAt!: string | null;
}

export class OwnTaxRegistrationBody {
  @ApiProperty({ description: 'IANA zone.' }) zone!: string;
  @ApiProperty({ type: OwnTaxAnswerBody, nullable: true }) answer!: OwnTaxAnswerBody | null;
  @ApiProperty({ type: OwnTaxReportBody, nullable: true, description: 'The newest one.' })
  report!: OwnTaxReportBody | null;
}

export class OwnTaxReportRequest {
  @ApiProperty() registered!: boolean;
  @ApiPropertyOptional({
    ...DATE,
    description:
      'The day the answer changed, today at the latest. Required for a changed answer; left out ' +
      'for the answer in force and for a first "not registered".',
  })
  effectiveFrom?: string;
}

export class OwnTaxReportWithdrawRequest {
  @ApiProperty() reportId!: string;
  @ApiProperty() version!: number;
}

const reportBody = (report: OwnTaxReportView): OwnTaxReportBody => ({
  id: report.id,
  version: report.version,
  registered: report.registered,
  effectiveFrom: report.effectiveFromLocal?.toString() ?? null,
  createdAt: report.createdAt.toString(),
  status: report.status,
  refusal: report.refusal,
  closedAt: report.closedAt?.toString() ?? null,
});

/**
 * The seller's own page about its tax registration (tax section PR 4.1; ADR-0073 decision 2.6). The
 * seller is the session's, never the request's. Every answer is `no-store`.
 */
@ApiTags('sellers')
@RoutePopulation('seller')
@ReadsSession()
@Controller('sellers/own-tax-registration')
export class OwnTaxRegistrationController {
  constructor(
    private readonly read: OwnTaxRegistrationRead,
    private readonly create: OwnTaxReportCreate,
    private readonly withdraw: OwnTaxReportWithdraw,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Read my tax registration (seller)',
    description:
      'The answer in force, whether the official register agrees, and the newest report. Seller ' +
      'Owner only (sellers.business-identity.edit), approved sellers.',
  })
  @ApiOkResponse({ type: OwnTaxRegistrationBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'sellers.unavailable' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnTaxRegistrationBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, {});
    if (!result.ok) throw taxReportRefusal(result.error, response);
    const { zone, answer, report } = result.value;
    return {
      zone,
      answer:
        answer === null
          ? null
          : {
              registered: answer.registered,
              from: answer.from.toString(),
              state: answer.state,
              settleBy: answer.settleBy?.toString() ?? null,
            },
      report: report === null ? null : reportBody(report),
    };
  }

  @Post('report')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Report my tax registration (seller)',
    description:
      'A changed answer, or that the answer in force is right. It has no effect until the official ' +
      'register gives the same answer (asked once, at once) or an admin records it with evidence; ' +
      'the answer says which. One open report, three in 24 hours. Audited. Seller Owner only.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: OwnTaxReportRequest })
  @ApiOkResponse({ type: OwnTaxReportBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'tax-report.open-exists, tax.registration-unchanged or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description: 'tax-report.too-many or request.throttled (Retry-After)',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'sellers.unavailable' })
  async report(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<OwnTaxReportBody> {
    requireJson(request);
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.create.execute(context, { body });
    if (!result.ok) throw taxReportRefusal(result.error, response);
    return reportBody(result.value);
  }

  @Post('report/withdraw')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Take my open tax report back (seller)',
    description: 'The open report at the version that was read. Audited. Seller Owner only.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: OwnTaxReportWithdrawRequest })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'tax-report.not-open or conflict.stale' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled (Retry-After)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'sellers.unavailable' })
  async takeBack(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<void> {
    requireJson(request);
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.withdraw.execute(context, { body });
    if (!result.ok) throw taxReportRefusal(result.error, response);
  }
}
