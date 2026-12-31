import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { EXPORT_FORMATS, writeChunks } from '../../../platform/list-export';
import { ExportBackupRuns } from '../application/use-cases/export-backup-runs.use-case';
import { QueryBackupRuns } from '../application/use-cases/query-backup-runs.use-case';
import { ViewBackupStatus } from '../application/use-cases/view-backup-status.use-case';
import {
  BACKUP_EXPORT_COLUMNS,
  BACKUP_OUTCOMES,
  BACKUP_SORTS,
  BACKUP_STARTED_BY,
  BACKUP_VIEWS,
} from '../domain/backup-run';
import {
  backupRunPageBody,
  BackupRunPageBody,
  backupStatusBody,
  BackupStatusBody,
} from './backups.dto';
import { fail, numbersOf, refusal } from './http-answers';

const ERROR = { type: Object };

/** Audit Logs > Backups: what the automatic backups of the server did. Read only. */
@ApiTags('security')
@RoutePopulation('admin')
@Controller('security/admin/backups')
export class AdminBackupsController {
  readonly #logger = new Logger('AdminBackupsController');

  constructor(
    private readonly status: ViewBackupStatus,
    private readonly runs: QueryBackupRuns,
    private readonly exportRuns: ExportBackupRuns,
  ) {}

  #log(msg: string, context: CallContext, outcome: string): void {
    const { market, correlationId } = context;
    this.#logger.log({ msg, outcome, marketId: market.marketId, correlationId });
  }

  @Get('status')
  @ApiOperation({
    summary: 'How the automatic backups stand (admin)',
    description:
      'Needs security.backups.view. The backups are of the whole database, so every Market gets the ' +
      'same answer. The backup container reports every five minutes.',
  })
  @ApiOkResponse({ type: BackupStatusBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async getStatus(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.status.execute(context, {});
    this.#log(
      'security.view-backup-status-route',
      context,
      result.ok ? result.value.state : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return backupStatusBody(result.value);
  }

  @Get()
  @ApiOperation({
    summary: 'The log of the automatic backups as a super list (admin)',
    description:
      'Needs security.backups.view. Finished full backups, restore tests (drill) and restores, newest ' +
      'first. The reason of a failure is only in the log of the container; here is the step.',
  })
  @ApiQuery({ name: 'view', required: false, enum: BACKUP_VIEWS })
  @ApiQuery({ name: 'outcome', required: false, enum: BACKUP_OUTCOMES })
  @ApiQuery({ name: 'startedBy', required: false, enum: BACKUP_STARTED_BY })
  @ApiQuery({ name: 'from', required: false, description: 'Started at or after (ISO instant).' })
  @ApiQuery({ name: 'to', required: false, description: 'Started before (ISO instant).' })
  @ApiQuery({ name: 'sort', required: false, enum: BACKUP_SORTS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiOkResponse({ type: BackupRunPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async getRuns(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.runs.execute(context, numbersOf(query));
    this.#log(
      'security.query-backup-runs-route',
      context,
      result.ok ? 'listed' : result.error.code,
    );
    if (!result.ok) throw refusal({ ...result.error }, context, this.#logger);
    return backupRunPageBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export the log of the automatic backups (admin)',
    description:
      'Needs security.backups.view. `format` is csv (default) or xlsx. `columns` is the ' +
      `comma-separated optional columns (${BACKUP_EXPORT_COLUMNS.join(', ')}). The rows are \`ids\` ` +
      '(at most 200) or what the keys of the list match, at most 10,000 (more: batch.too-large).',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiOkResponse({ description: 'backups-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'security.backup-run-not-found' })
  async downloadRuns(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.exportRuns.execute(context, query);
    this.#log(
      'security.export-backup-runs-route',
      context,
      result.ok ? 'export' : result.error.code,
    );
    if (!result.ok) {
      if (result.error.code === 'batch.too-large') {
        const { max, total } = result.error;
        throw fail(413, 'batch.too-large', { max, ...(total === undefined ? {} : { total }) });
      }
      throw refusal({ ...result.error }, context, this.#logger);
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      this.#log('security.export-backup-runs-route', context, 'stream-failed');
      response.destroy();
    }
  }
}
