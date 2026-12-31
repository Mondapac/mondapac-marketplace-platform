import { Controller, Get, Logger, Param, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ListAuditLogChoices } from '../application/use-cases/list-audit-log-choices.use-case';
import { AUDIT_LOG_VIEWS, ListAuditLog } from '../application/use-cases/list-audit-log.use-case';
import { ViewAuditLogEntry } from '../application/use-cases/view-audit-log-entry.use-case';
import {
  AuditLogChoicesBody,
  auditLogChoicesBody,
  AuditLogEntryBody,
  auditLogEntryBody,
  AuditLogPageBody,
  auditLogPageBody,
} from './audit-log.dto';
import { fail, numbersOf, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * The audit of the Market for admins (docs/design/domain/platform-audit.md 10): the Activity list
 * and one record. Read only, `Cache-Control: no-store`. Logs the outcome only; never a search text,
 * an id or a value.
 */
@ApiTags('security')
@RoutePopulation('admin')
@ReadsSession()
@Controller('security/admin/audit-log')
export class AdminAuditLogController {
  readonly #logger = new Logger('AdminAuditLogController');

  constructor(
    private readonly list: ListAuditLog,
    private readonly view: ViewAuditLogEntry,
    private readonly choices: ListAuditLogChoices,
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
    summary: 'The audit of the Market (admin)',
    description:
      'Needs security.audit-log.view. Newest first; direction=asc turns it round; time is the only ' +
      'sort. Without from and to: all time. A row names the changed fields and never holds a value. ' +
      '`q` is an id in full (every row about it), an order number (rows on that order, not on the ' +
      'orders of its sellers), or words of the action’s name. ' +
      'total stops at 10,000 and totalCapped says that more rows match. A page by its number ' +
      '(page), or after the last row seen (after = the previous answer’s next), which new rows do ' +
      'not shift. Opening the list is audited once per admin and hour.',
  })
  @ApiQuery({ name: 'view', required: false, enum: AUDIT_LOG_VIEWS })
  @ApiQuery({ name: 'q', required: false, description: 'At most 80 characters.' })
  @ApiQuery({ name: 'from', required: false, description: 'At or after (ISO instant).' })
  @ApiQuery({ name: 'to', required: false, description: 'Before (ISO instant).' })
  @ApiQuery({ name: 'actor', required: false, description: 'The account that acted.' })
  @ApiQuery({ name: 'actorType', required: false, enum: ['account', 'anonymous', 'system'] })
  @ApiQuery({ name: 'module', required: false })
  @ApiQuery({ name: 'area', required: false })
  @ApiQuery({ name: 'action', required: false })
  @ApiQuery({
    name: 'seller',
    required: false,
    description: 'A seller id: rows on the seller, and rows whose fields name it.',
  })
  @ApiQuery({ name: 'targetType', required: false })
  @ApiQuery({
    name: 'target',
    required: false,
    description:
      'The id of the changed record. Without targetType, rows of a type that no module registers ' +
      'any more are not found.',
  })
  @ApiQuery({ name: 'request', required: false, description: 'Rows of one request.' })
  @ApiQuery({ name: 'sort', required: false, enum: ['occurred'] })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'after', required: false })
  @ApiOkResponse({ type: AuditLogPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async getList(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, numbersOf(query));
    this.#log('security.list-audit-log-route', context, result.ok ? 'listed' : result.error.code);
    if (!result.ok) throw refusal({ ...result.error }, context, this.#logger);
    return auditLogPageBody(result.value);
  }

  @Get('filters')
  @ApiOperation({
    summary: 'What the filters of the audit list offer (admin)',
    description:
      'Needs security.audit-log.view. The modules, areas, record types and actions the audit knows, ' +
      'for the pickers of the list. Codes with the English name of each action; no record is read.',
  })
  @ApiOkResponse({ type: AuditLogChoicesBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async getFilters(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuditLogChoicesBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.choices.execute(context, undefined);
    this.#log(
      'security.audit-log-filters-route',
      context,
      result.ok ? 'listed' : result.error.code,
    );
    if (!result.ok) throw refusal({ ...result.error }, context, this.#logger);
    return auditLogChoicesBody(result.value);
  }

  @Get(':entryId')
  @ApiOperation({
    summary: 'One record of the audit (admin)',
    description:
      'Needs security.audit-log.view. Values are shown by the kind the action declares; an amount, ' +
      'a rate, points and a postcode also need the owning module’s view key. A session id and an ' +
      'undeclared field are never shown. Opening a record is audited once per admin, record and ' +
      'hour, and limited to 300 records an hour (429 request.throttled with Retry-After).',
  })
  @ApiOkResponse({ type: AuditLogEntryBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'security.audit-entry-not-found' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled' })
  async getEntry(
    @Call() context: CallContext,
    @Param('entryId') entryId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { entryId });
    this.#log('security.view-audit-entry-route', context, result.ok ? 'shown' : result.error.code);
    if (!result.ok) {
      if (result.error.code === 'request.throttled') {
        const { retryAfterSeconds } = result.error;
        response.setHeader('Retry-After', String(retryAfterSeconds));
        throw fail(429, 'request.throttled', { retryAfterSeconds });
      }
      throw refusal({ ...result.error }, context, this.#logger);
    }
    return auditLogEntryBody(result.value);
  }
}
