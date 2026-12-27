import { Body, Controller, Get, Header, HttpCode, Logger, Param, Post, Req } from '@nestjs/common';
import type { HttpException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CancelLawRuleChange } from '../application/use-cases/cancel-law-rule-change.use-case';
import { DecideLawRuleHold } from '../application/use-cases/decide-law-rule-hold.use-case';
import { PreviewLawRuleChange } from '../application/use-cases/preview-law-rule-change.use-case';
import { ScheduleLawRuleChange } from '../application/use-cases/schedule-law-rule-change.use-case';
import { ViewLawRules } from '../application/use-cases/view-law-rules.use-case';
import { closedBody, refusal } from './http-answers';
import {
  CancelLawRuleRequest,
  LawRuleChangeRequest,
  LawRuleHoldRefBody,
  lawRuleHoldRefBody,
  LawRuleHoldRequest,
  LawRulePreviewBody,
  lawRulePreviewBody,
  LawRulesBody,
  lawRulesBody,
  LawRuleVersionRef,
  ScheduleLawRuleRequest,
} from './law-rules.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const CODE_DENIED = {
  ...ERROR,
  description: 'access.denied, request.csrf or second-factor.required (details.actionKey)',
};
const CONFLICT = {
  ...ERROR,
  description: 'settings.conflict (another change came first) or tax.second-admin-no-step',
};
const UNAVAILABLE = { ...ERROR, description: 'access.unavailable' };
const CHANGE = ['rule', 'values', 'startsNow', 'startsOn', 'followsId'];

/**
 * The law and tax rules of the Market, for admins (ADR-0076). Thin adapters: each use case does its work
 * behind its gate.
 */
@ApiTags('settings')
@RoutePopulation('admin')
@ReadsSession()
@Controller('settings/admin/law-rules')
export class AdminLawRulesController {
  readonly #logger = new Logger('AdminLawRulesController');

  constructor(
    private readonly viewRules: ViewLawRules,
    private readonly previewChange: PreviewLawRuleChange,
    private readonly scheduleChange: ScheduleLawRuleChange,
    private readonly cancelChange: CancelLawRuleChange,
    private readonly decideHold: DecideLawRuleHold,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The law and tax rules of the Market (admin)',
    description:
      'Needs settings.law-rules.view. Every rule with its limits and what applies now, and the ' +
      'latest changes with their state.',
  })
  @ApiOkResponse({ type: LawRulesBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(@Call() context: CallContext): Promise<LawRulesBody> {
    return lawRulesBody(
      await this.#answer('settings.view-law-rules-route', context, null, () =>
        this.viewRules.execute(context, {}),
      ),
    );
  }

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'What a change of a rule would do (admin)',
    description:
      'Needs settings.law-rules.manage (protected); refused in an acting-as session. Stores ' +
      'nothing. Answers the first day the change may start on and the `subject` its two-step code ' +
      'is asked for, and how many of the records there now a shorter period deletes.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: LawRuleChangeRequest })
  @ApiOkResponse({ type: LawRulePreviewBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async preview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<LawRulePreviewBody> {
    return lawRulePreviewBody(
      await this.#answer(
        'settings.preview-law-rule-route',
        context,
        closedBody(request, body, CHANGE),
        () => this.previewChange.execute(context, body),
      ),
    );
  }

  @Post('versions')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Schedule a change of a rule (admin)',
    description:
      'Needs settings.law-rules.manage (protected), a reason and a fresh two-step code given for ' +
      "the preview's `subject` (action settings.law-rule.schedule); refused in an acting-as " +
      'session. A change that takes something away starts after its notice only. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ScheduleLawRuleRequest })
  @ApiCreatedResponse({ type: LawRuleVersionRef })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  schedule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<LawRuleVersionRef> {
    return this.#answer(
      'settings.schedule-law-rule-route',
      context,
      closedBody(request, body, [...CHANGE, 'reason']),
      () => this.scheduleChange.execute(context, body),
    );
  }

  @Post('versions/:versionId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Cancel a change of a rule before its start (admin)',
    description:
      'Needs settings.law-rules.manage (protected), a reason and a fresh two-step code given for ' +
      "the change's id (action settings.law-rule.cancel); refused in an acting-as session. Audited.",
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'versionId', format: 'uuid' })
  @ApiBody({ type: CancelLawRuleRequest })
  @ApiOkResponse({ type: LawRuleVersionRef })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'settings.law-rule-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'settings.conflict, settings.law-rule-started, settings.law-rule-followed, ' +
      'settings.law-rule-cancel-notice or tax.second-admin-no-step',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  cancel(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('versionId') versionId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<LawRuleVersionRef> {
    return this.#answer(
      'settings.cancel-law-rule-route',
      context,
      closedBody(request, body, ['reason']),
      () => this.cancelChange.execute(context, { versionId, reason: body.reason }),
    );
  }

  @Post('holds')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Stop the clean-up of a retention rule, or end that stop (admin)',
    description:
      'Needs settings.law-rules.manage (protected), a reason and a fresh two-step code given for ' +
      '`<rule>:<seq>:hold` or `<rule>:<seq>:release` (action settings.law-rule.hold); refused in an ' +
      'acting-as session. A stop counts at once, its end after 30 days. It never stops the ' +
      'deletion a person asked for. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: LawRuleHoldRequest })
  @ApiCreatedResponse({ type: LawRuleHoldRefBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async hold(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<LawRuleHoldRefBody> {
    return lawRuleHoldRefBody(
      await this.#answer(
        'settings.decide-law-rule-hold-route',
        context,
        closedBody(request, body, ['rule', 'held', 'seq', 'reason']),
        () => this.decideHold.execute(context, body),
      ),
    );
  }

  /** Refuses a bad body, runs the use case and logs the outcome: ids and codes only. */
  async #answer<T>(
    msg: string,
    context: CallContext,
    problem: HttpException | null,
    run: () => Promise<Result<T, { readonly code: string }>>,
  ): Promise<T> {
    if (problem !== null) throw problem;
    const result = await run();
    this.#logger.log({
      msg,
      outcome: result.ok ? 'done' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
