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
import { CreateOwnRegistration } from '../application/use-cases/create-own-registration.use-case';
import { DiscardOwnRegistration } from '../application/use-cases/discard-own-registration.use-case';
import { ListOwnRegistrations } from '../application/use-cases/list-own-registrations.use-case';
import { RecordOwnRegistration } from '../application/use-cases/record-own-registration.use-case';
import { WithdrawOwnRegistration } from '../application/use-cases/withdraw-own-registration.use-case';
import { closedBody, refusal } from './http-answers';
import {
  OwnRegistrationChangedBody,
  OwnRegistrationDecisionRequest,
  OwnRegistrationDiscardRequest,
  OwnRegistrationDraftRequest,
  OwnRegistrationsBody,
  ownRegistrationsBody,
} from './own-registrations.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const PERIOD = { name: 'periodId', format: 'uuid' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const CODE = {
  ...ERROR,
  description: 'access.denied, request.csrf or second-factor.required (details.actionKey)',
};
const NOT_FOUND = { ...ERROR, description: 'tax.own-registration-not-found' };
const UNAVAILABLE = { ...ERROR, description: 'tax.unavailable or access.unavailable' };

/**
 * Whether Mondapac itself is registered for the Market's indirect tax, for admins (ADR-0073 decision 6):
 * dated periods, unknown before the first one. Recording and withdrawing take a reason and a two-step
 * code given for the period's `subject`. Thin adapters: each use case does its work behind its gate.
 */
@ApiTags('tax')
@RoutePopulation('admin')
@ReadsSession()
@Controller('tax/admin/own-registrations')
export class AdminOwnRegistrationsController {
  readonly #logger = new Logger('AdminOwnRegistrationsController');

  constructor(
    private readonly list: ListOwnRegistrations,
    private readonly create: CreateOwnRegistration,
    private readonly discard: DiscardOwnRegistration,
    private readonly record: RecordOwnRegistration,
    private readonly withdraw: WithdrawOwnRegistration,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Mondapac's own tax registration (admin)",
    description: 'Needs tax.own-registration.view (protected). The status now and every period.',
  })
  @ApiOkResponse({ type: OwnRegistrationsBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(@Call() context: CallContext): Promise<OwnRegistrationsBody> {
    return ownRegistrationsBody(
      await this.#answer('list', context, null, () => this.list.execute(context, {})),
    );
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Prepare a period of Mondapac's own registration (admin)",
    description:
      'Needs tax.own-registration.manage (protected). A new period after the last one, or the ' +
      'correction of a recorded one between its neighbours; one at a time. It counts the paid orders ' +
      'of the time it changes, and changes nothing until it is recorded. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: OwnRegistrationDraftRequest })
  @ApiCreatedResponse({ type: OwnRegistrationChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiConflictResponse({ ...ERROR, description: 'tax.own-registration-prepared or conflict.stale' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  prepare(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
  ): Promise<OwnRegistrationChangedBody> {
    return this.#answer(
      'create',
      context,
      closedBody(request, body, ['registered', 'startsOn', 'replacesId']),
      () => this.create.execute(context, { body }),
    );
  }

  @Post(':periodId/discard')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Discard a prepared period (admin)',
    description: 'Needs tax.own-registration.manage (protected). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PERIOD)
  @ApiBody({ type: OwnRegistrationDiscardRequest })
  @ApiOkResponse({ type: OwnRegistrationChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale or tax.own-registration-state' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  remove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('periodId') periodId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<OwnRegistrationChangedBody> {
    return this.#answer('discard', context, closedBody(request, body, ['version']), () =>
      this.discard.execute(context, { periodId, version: body.version }),
    );
  }

  @Post(':periodId/record')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Record a prepared period (admin)',
    description:
      'Needs tax.own-registration.manage (protected), a reason and a fresh two-step code given for the ' +
      "period's `subject` (action tax.own-registration.record). New orders take the status from its " +
      'start on; placed orders keep theirs. A corrected period is kept as replaced. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PERIOD)
  @ApiBody({ type: OwnRegistrationDecisionRequest })
  @ApiOkResponse({ type: OwnRegistrationChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'conflict.stale, tax.own-registration-state, tax.second-admin-required or ' +
      'tax.second-admin-waiting',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  confirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('periodId') periodId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<OwnRegistrationChangedBody> {
    return this.#answer('record', context, closedBody(request, body, ['version', 'reason']), () =>
      this.record.execute(context, { periodId, version: body.version, reason: body.reason }),
    );
  }

  @Post(':periodId/withdraw')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Withdraw the last recorded period (admin)',
    description:
      'Needs tax.own-registration.manage (protected), a reason and a fresh two-step code given for the ' +
      "period's `subject` (action tax.own-registration.withdraw). The period before it holds again, or " +
      'the status is unknown. Refused while a second admin is required. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PERIOD)
  @ApiBody({ type: OwnRegistrationDecisionRequest })
  @ApiOkResponse({ type: OwnRegistrationChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'conflict.stale, tax.own-registration-state (another period follows it), ' +
      'tax.own-registration-prepared or tax.second-admin-no-step',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  revoke(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('periodId') periodId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<OwnRegistrationChangedBody> {
    return this.#answer('withdraw', context, closedBody(request, body, ['version', 'reason']), () =>
      this.withdraw.execute(context, { periodId, version: body.version, reason: body.reason }),
    );
  }

  /** Runs the use case unless the body was refused, logs the outcome by code and maps a refusal. */
  async #answer<T>(
    route: string,
    context: CallContext,
    refused: HttpException | null,
    run: () => Promise<Result<T, { readonly code: string }>>,
  ): Promise<T> {
    if (refused !== null) throw refused;
    const result = await run();
    this.#logger.log({
      msg: `tax.${route}-own-registration-route`,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
