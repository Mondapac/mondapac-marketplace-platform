import { Controller, Get, HttpCode, Logger, Post, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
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
import { RequestAuditCheck } from '../application/use-cases/request-audit-check.use-case';
import { ViewAuditIntegrity } from '../application/use-cases/view-audit-integrity.use-case';
import {
  AuditCheckRequestedBody,
  AuditIntegrityBody,
  auditIntegrityBody,
} from './audit-integrity.dto';
import { fail, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * The checks of the audit log for admins (docs/design/domain/platform-audit.md 8.1): what the last
 * ones found, and "Check now". `Cache-Control: no-store`. Logs the outcome only.
 */
@ApiTags('security')
@RoutePopulation('admin')
@ReadsSession()
@Controller('security/admin/audit-integrity')
export class AdminAuditIntegrityController {
  readonly #logger = new Logger('AdminAuditIntegrityController');

  constructor(
    private readonly view: ViewAuditIntegrity,
    private readonly ask: RequestAuditCheck,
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
    summary: 'What the last checks of the audit log found (admin)',
    description:
      'Needs security.audit-integrity.view. A report, not evidence: it is kept in the database it ' +
      'is about.',
  })
  @ApiOkResponse({ type: AuditIntegrityBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async get(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, undefined);
    const outcome = result.ok ? 'shown' : result.error.code;
    this.#log('security.view-audit-integrity-route', context, outcome);
    if (!result.ok) throw refusal({ ...result.error }, context, this.#logger);
    return auditIntegrityBody(result.value);
  }

  @Post('checks')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Ask for a full check of the audit log (admin)',
    description:
      'Needs security.audit-integrity.run. The worker starts it within seconds; the result shows ' +
      'on the GET. One open request at a time and at most one an hour in a Market. Audited.',
  })
  @ApiAcceptedResponse({ type: AuditCheckRequestedBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiConflictResponse({ ...ERROR, description: 'security.audit-check-open' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled, with Retry-After' })
  async request(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuditCheckRequestedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.ask.execute(context, undefined);
    const outcome = result.ok ? 'requested' : result.error.code;
    this.#log('security.request-audit-check-route', context, outcome);
    if (!result.ok) {
      if (result.error.code === 'request.throttled') {
        const { retryAfterSeconds } = result.error;
        response.setHeader('Retry-After', String(retryAfterSeconds));
        throw fail(429, 'request.throttled', { retryAfterSeconds });
      }
      throw refusal({ ...result.error }, context, this.#logger);
    }
    return { requestedAt: result.value.requestedAt.toString() };
  }
}
