import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';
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
import { ApproveTaxProposal } from '../application/use-cases/approve-tax-proposal.use-case';
import { ChangeTaxSettings } from '../application/use-cases/change-tax-settings.use-case';
import { ProposeTaxSetting } from '../application/use-cases/propose-tax-setting.use-case';
import { ViewTaxSettings } from '../application/use-cases/view-tax-settings.use-case';
import { WithdrawTaxProposal } from '../application/use-cases/withdraw-tax-proposal.use-case';
import { closedBody, refusal } from './http-answers';
import { SettingsChangeListBody, settingsChangeListBody } from './settings.dto';
import {
  ChangeTaxSettingsRequest,
  ProposedTaxSettingBody,
  ProposeTaxSettingRequest,
  TaxProposalRef,
  TaxSettingsBody,
  taxSettingsBody,
} from './tax-settings.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ID = { name: 'proposalId', format: 'uuid' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const NOT_FOUND = { ...ERROR, description: 'settings.proposal-not-found' };
const UNAVAILABLE = { ...ERROR, description: 'access.unavailable' };

/**
 * The Tax settings page of the Market, for admins (ADR-0073 decisions 6.2 and 10; tax section PR 1.1).
 * Thin adapters: each use case does its work behind its gate.
 */
@ApiTags('settings')
@RoutePopulation('admin')
@ReadsSession()
@Controller('settings/admin/tax')
export class AdminTaxSettingsController {
  readonly #logger = new Logger('AdminTaxSettingsController');

  constructor(
    private readonly viewSettings: ViewTaxSettings,
    private readonly changeSettings: ChangeTaxSettings,
    private readonly proposeSetting: ProposeTaxSetting,
    private readonly approveProposal: ApproveTaxProposal,
    private readonly withdrawProposal: WithdrawTaxProposal,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The Tax settings page of the Market (admin)',
    description:
      'Needs settings.tax.view. The settings with their versions, what comes from the ' +
      "Market's configuration, and the open proposals of the two tax controls.",
  })
  @ApiOkResponse({ type: TaxSettingsBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(@Call() context: CallContext): Promise<TaxSettingsBody> {
    return taxSettingsBody(
      await this.#answer('settings.view-tax-settings-route', context, null, () =>
        this.viewSettings.execute(context, {}),
      ),
    );
  }

  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Save the seller warning and the report period (admin)',
    description:
      'Needs settings.tax.manage (protected); refused in an acting-as session. All or nothing. ' +
      'The two tax controls are not accepted here. Audited; where the Market reviews the ' +
      'marketplace area `note` is required and each change opens a review request.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeTaxSettingsRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async save(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<SettingsChangeListBody> {
    return settingsChangeListBody(
      await this.#answer(
        'settings.change-tax-settings-route',
        context,
        closedBody(request, body, ['changes', 'note']),
        () => this.changeSettings.execute(context, { changes: body.changes, note: body.note }),
      ),
    );
  }

  @Post('proposals')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Propose another value for a tax control (admin)',
    description:
      'Needs settings.tax.manage (protected) and a reason; refused in an acting-as session. ' +
      'Nothing changes yet. It replaces the open proposal for the same setting. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ProposeTaxSettingRequest })
  @ApiCreatedResponse({ type: ProposedTaxSettingBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  propose(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<ProposedTaxSettingBody> {
    return this.#answer(
      'settings.propose-tax-setting-route',
      context,
      closedBody(request, body, ['code', 'value', 'expectedVersion', 'reason']),
      () => this.proposeSetting.execute(context, body),
    );
  }

  @Post('proposals/:proposalId/approve')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Approve a proposed tax control (admin)',
    description:
      'Needs settings.tax.manage (protected) and a fresh two-step code given for the ' +
      "proposal's `subject` (action settings.tax-control.change); refused in an acting-as " +
      'session. While a second admin is required the proposer cannot approve. In force at once. ' +
      'Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ID)
  @ApiOkResponse({ type: TaxProposalRef })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf or second-factor.required (details.actionKey)',
  })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'settings.conflict (the setting changed since), tax.second-admin-required, ' +
      'tax.second-admin-waiting or tax.second-admin-missing',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  approve(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('proposalId') proposalId: string,
    @Body() body: unknown,
  ): Promise<TaxProposalRef> {
    return this.#answer(
      'settings.approve-tax-proposal-route',
      context,
      closedBody(request, body, []),
      () => this.approveProposal.execute(context, { proposalId }),
    );
  }

  @Post('proposals/:proposalId/withdraw')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Withdraw a proposed tax control (admin)',
    description:
      'Needs settings.tax.manage (protected); one admin is enough, because the control stays as ' +
      'it is. Refused in an acting-as session. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ID)
  @ApiOkResponse({ type: TaxProposalRef })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  withdraw(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('proposalId') proposalId: string,
    @Body() body: unknown,
  ): Promise<TaxProposalRef> {
    return this.#answer(
      'settings.withdraw-tax-proposal-route',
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
