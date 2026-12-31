import {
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
  ApiForbiddenResponse,
  ApiHeader,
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
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { writeChunks } from '../../../platform/list-export';
import {
  AUDIT_CHECK_EXPORT_KEYS,
  ExportAuditChecks,
} from '../application/use-cases/export-audit-checks.use-case';
import { QueryAuditChecks } from '../application/use-cases/query-audit-checks.use-case';
import { ViewAuditCheck } from '../application/use-cases/view-audit-check.use-case';
import { SECURITY_AUDIT_INTEGRITY_EXPORT_STEP_UP } from '../contracts/step-up';
import {
  AUDIT_CHECK_COPIES,
  AUDIT_CHECK_KINDS,
  AUDIT_CHECK_RESULTS,
  AUDIT_CHECK_SORTS,
  AUDIT_CHECK_STARTED_BY,
  AUDIT_CHECK_VIEWS,
  AUDIT_FINDING_SEVERITIES,
} from '../domain/audit-check-list';
import { AUDIT_FINDING_TYPES } from '../../../platform/audit/audit-finding-policy';
import {
  AuditCheckDetailBody,
  auditCheckDetailBody,
  AuditCheckPageBody,
  auditCheckPageBody,
  ExportAuditChecksRequest,
} from './audit-checks.dto';
import { closedBody, fail, numbersOf, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * The list of the checks of the audit log, one of them with its findings, and the list as a file
 * (docs/design/domain/platform-audit.md 8.1). `Cache-Control: no-store`. Logs the outcome only.
 */
@ApiTags('security')
@RoutePopulation('admin')
@ReadsSession()
@Controller('security/admin/audit-integrity/checks')
export class AdminAuditChecksController {
  readonly #logger = new Logger('AdminAuditChecksController');

  constructor(
    private readonly checks: QueryAuditChecks,
    private readonly view: ViewAuditCheck,
    private readonly exportChecks: ExportAuditChecks,
  ) {}

  #log(msg: string, context: CallContext, outcome: string): void {
    const { market, correlationId } = context;
    this.#logger.log({ msg, outcome, marketId: market.marketId, correlationId });
  }

  @Get()
  @ApiOperation({
    summary: 'The checks of the audit log as a super list (admin)',
    description:
      'Needs security.audit-integrity.view. Newest first. `finding` and `severity` match a check ' +
      'that ran while such a finding was open.',
  })
  @ApiQuery({ name: 'view', required: false, enum: AUDIT_CHECK_VIEWS })
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'The id of a check or of a record, or a record number.',
  })
  @ApiQuery({ name: 'from', required: false, description: 'Started at or after (ISO instant).' })
  @ApiQuery({ name: 'to', required: false, description: 'Started before (ISO instant).' })
  @ApiQuery({ name: 'kind', required: false, enum: AUDIT_CHECK_KINDS })
  @ApiQuery({ name: 'result', required: false, enum: AUDIT_CHECK_RESULTS })
  @ApiQuery({ name: 'copy', required: false, enum: AUDIT_CHECK_COPIES })
  @ApiQuery({ name: 'finding', required: false, enum: AUDIT_FINDING_TYPES })
  @ApiQuery({ name: 'severity', required: false, enum: AUDIT_FINDING_SEVERITIES })
  @ApiQuery({ name: 'startedBy', required: false, enum: AUDIT_CHECK_STARTED_BY })
  @ApiQuery({ name: 'sort', required: false, enum: AUDIT_CHECK_SORTS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiOkResponse({ type: AuditCheckPageBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed (details.fields); from too-wide: ask for a shorter time',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async list(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuditCheckPageBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.checks.execute(context, numbersOf(query));
    this.#log(
      'security.query-audit-checks-route',
      context,
      result.ok ? 'listed' : result.error.code,
    );
    if (!result.ok) throw refusal({ ...result.error }, context, this.#logger);
    return auditCheckPageBody(result.value);
  }

  @Post('export')
  @HttpCode(200)
  @RequiresStepUp(SECURITY_AUDIT_INTEGRITY_EXPORT_STEP_UP)
  @ApiOperation({
    summary: 'The checks of the audit log as a CSV or XLSX file (admin)',
    description:
      'Needs security.audit-integrity.view and spends a fresh two-step code for ' +
      `\`${SECURITY_AUDIT_INTEGRITY_EXPORT_STEP_UP}\`. The rows are \`ids\` (at most 200) or what ` +
      'the filters of the list match (the same keys, in the body), at most 10,000: more is refused ' +
      'whole. Audited with the admin and the count.',
  })
  @ApiHeader({
    name: CSRF_HEADER,
    required: true,
    description: 'The CSRF token of the session',
  })
  @ApiBody({ type: ExportAuditChecksRequest })
  @ApiOkResponse({ description: 'audit-checks-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, second-factor.required or second-factor.enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'security.audit-check-not-found: no row' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'security.names-unavailable' })
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
    @Body() body: unknown,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, AUDIT_CHECK_EXPORT_KEYS);
    if (invalid !== null) throw invalid;
    const result = await this.exportChecks.execute(context, body as Record<string, unknown>);
    this.#log(
      'security.export-audit-checks-route',
      context,
      result.ok ? 'export' : result.error.code,
    );
    if (!result.ok) {
      const { error } = result;
      if (error.code === 'batch.too-large') throw fail(413, error.code, { max: error.max });
      if ('actionKey' in error) throw fail(403, error.code, { actionKey: error.actionKey });
      throw refusal({ ...error }, context, this.#logger);
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      this.#log('security.export-audit-checks-route', context, 'stream-failed');
      response.destroy();
    }
  }

  @Get(':checkId')
  @ApiOperation({
    summary: 'One check of the audit log with its findings (admin)',
    description:
      'Needs security.audit-integrity.view. The findings that were open while the check ran, also ' +
      'the ones the sealer reported itself. A code, a record number and ids; never the content of ' +
      'a record.',
  })
  @ApiOkResponse({ type: AuditCheckDetailBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'security.audit-check-not-found' })
  async one(
    @Call() context: CallContext,
    @Param('checkId') checkId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuditCheckDetailBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, checkId);
    this.#log('security.view-audit-check-route', context, result.ok ? 'shown' : result.error.code);
    if (!result.ok) throw refusal({ ...result.error }, context, this.#logger);
    return auditCheckDetailBody(result.value);
  }
}
