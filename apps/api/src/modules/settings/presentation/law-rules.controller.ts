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
import { ApproveLawRuleProposal } from '../application/use-cases/approve-law-rule-proposal.use-case';
import { ProposeLawRuleChange } from '../application/use-cases/propose-law-rule-change.use-case';
import { WithdrawLawRuleProposal } from '../application/use-cases/withdraw-law-rule-proposal.use-case';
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
  LawRuleProposalRefBody,
  lawRulePreviewBody,
  LawRulesBody,
  lawRulesBody,
  LawRuleVersionRef,
  ProposeLawRuleRequest,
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
    private readonly proposeChange: ProposeLawRuleChange,
    private readonly approveProposal: ApproveLawRuleProposal,
    private readonly withdrawProposal: WithdrawLawRuleProposal,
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

  @Post('proposals')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Propose a change of a rule for a second admin (admin)',
    description:
      'Needs settings.law-rules.manage (protected) and a reason; refused in an acting-as session. ' +
      'Only while a second admin is required: a change, a cancellation that takes something away, ' +
      'or the end of a legal hold. It changes nothing before another admin approves it. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ProposeLawRuleRequest })
  @ApiCreatedResponse({ type: LawRuleProposalRefBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'settings.law-rule-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'settings.conflict, settings.law-rule-proposal-open, settings.law-rule-started, ' +
      'settings.law-rule-followed or settings.law-rule-cancel-notice',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  propose(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<LawRuleProposalRefBody> {
    return this.#answer(
      'settings.propose-law-rule-route',
      context,
      closedBody(request, body, [...CHANGE, 'kind', 'versionId', 'seq', 'reason']),
      () => this.proposeChange.execute(context, body),
    );
  }

  @Post('proposals/:proposalId/approve')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Approve what another admin proposed for a rule (admin)',
    description:
      'Needs settings.law-rules.manage (protected) and a fresh two-step code given for the ' +
      "proposal's id (action settings.law-rule.approve); refused in an acting-as session. The " +
      'change is checked again, and its notice counts from now. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'proposalId', format: 'uuid' })
  @ApiOkResponse({ type: LawRuleProposalRefBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'settings.proposal-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'tax.second-admin-required, tax.second-admin-waiting, settings.conflict, ' +
      'settings.law-rule-started, settings.law-rule-followed or settings.law-rule-cancel-notice',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  approve(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('proposalId') proposalId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<LawRuleProposalRefBody> {
    return this.#answer(
      'settings.approve-law-rule-route',
      context,
      closedBody(request, body, []),
      () => this.approveProposal.execute(context, { proposalId }),
    );
  }

  @Post('proposals/:proposalId/withdraw')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Withdraw what waits for a second admin (admin)',
    description:
      'Needs settings.law-rules.manage (protected); refused in an acting-as session. The rule ' +
      'stays as it is, so one admin is enough. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'proposalId', format: 'uuid' })
  @ApiOkResponse({ type: LawRuleProposalRefBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'settings.proposal-not-found' })
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  withdraw(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('proposalId') proposalId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<LawRuleProposalRefBody> {
    return this.#answer(
      'settings.withdraw-law-rule-route',
      context,
      closedBody(request, body, []),
      () => this.withdrawProposal.execute(context, { proposalId }),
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
