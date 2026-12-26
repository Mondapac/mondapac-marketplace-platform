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
import { CancelRateVersion } from '../application/use-cases/cancel-rate-version.use-case';
import { CreateRateVersion } from '../application/use-cases/create-rate-version.use-case';
import { DiscardRateVersion } from '../application/use-cases/discard-rate-version.use-case';
import {
  ListRateVersions,
  type RateVersionFailure,
} from '../application/use-cases/list-rate-versions.use-case';
import { ScheduleRateVersion } from '../application/use-cases/schedule-rate-version.use-case';
import { TryAmount } from '../application/use-cases/try-amount.use-case';
import { UpdateRateVersion } from '../application/use-cases/update-rate-version.use-case';
import { closedBody, refusal } from './http-answers';
import {
  RateVersionCancelRequest,
  RateVersionChangedBody,
  RateVersionDiscardRequest,
  RateVersionDraftRequest,
  RateVersionListBody,
  RateVersionScheduleRequest,
  RateVersionUpdateRequest,
  rateVersionListBody,
  TryAmountBody,
  tryAmountBody,
  TryAmountRequest,
} from './rate-versions.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ID = { name: 'versionId', format: 'uuid' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const CODE = {
  ...ERROR,
  description: 'access.denied, request.csrf or second-factor.required (details.actionKey)',
};
const NOT_FOUND = { ...ERROR, description: 'tax.rate-version-not-found' };
const UNAVAILABLE = { ...ERROR, description: 'tax.unavailable or access.unavailable' };
const DRAFT_FIELDS = [
  'name',
  'categoryRatesBps',
  'deliveryRateBps',
  'commissionRateBps',
  'defaultRateBps',
  'startsOn',
  'startsNow',
];
const TRY_FIELDS = [
  'amountMinor',
  'categoryCode',
  'sellerRegistered',
  'commissionRateBps',
  'versionId',
];

/**
 * The Market's tax rates, for admins (ADR-0073 decision 1): the built-in rates and the dated versions.
 * Scheduling and cancelling take a reason and a two-step code given for the version's `subject`. Thin
 * adapters: each use case does its work behind its gate.
 */
@ApiTags('tax')
@RoutePopulation('admin')
@ReadsSession()
@Controller('tax/admin/rate-versions')
export class AdminRateVersionsController {
  readonly #logger = new Logger('AdminRateVersionsController');

  constructor(
    private readonly list: ListRateVersions,
    private readonly create: CreateRateVersion,
    private readonly update: UpdateRateVersion,
    private readonly discard: DiscardRateVersion,
    private readonly schedule: ScheduleRateVersion,
    private readonly cancel: CancelRateVersion,
    private readonly tryAmount: TryAmount,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "The Market's tax rates (admin)",
    description:
      'Needs tax.strategy.view. The built-in rates, the version in force and every version, newest first.',
  })
  @ApiOkResponse({ type: RateVersionListBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(@Call() context: CallContext): Promise<RateVersionListBody> {
    return rateVersionListBody(
      await this.#answer('tax.list-rate-versions-route', context, null, () =>
        this.list.execute(context, {}),
      ),
    );
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Prepare a rate version (admin)',
    description:
      'Needs tax.strategy.manage (protected). A draft with a rate for every tax category of the ' +
      'Market. It charges nothing until it is scheduled. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: RateVersionDraftRequest })
  @ApiCreatedResponse({ type: RateVersionChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiConflictResponse({ ...ERROR, description: 'tax.rate-version-too-many-drafts' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  define(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    return this.#answer(
      'tax.create-rate-version-route',
      context,
      closedBody(request, body, DRAFT_FIELDS),
      () => this.create.execute(context, { body }),
    );
  }

  @Post('try')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Try an amount (admin)',
    description:
      'Needs tax.strategy.view. The tax and the commission of one line, under the rates in force ' +
      'and under the chosen version. Nothing is stored.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: TryAmountRequest })
  @ApiOkResponse({ type: TryAmountBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async try(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<TryAmountBody> {
    return tryAmountBody(
      await this.#answer(
        'tax.try-amount-route',
        context,
        closedBody(request, body, TRY_FIELDS),
        () => this.tryAmount.execute(context, body),
      ),
    );
  }

  @Put(':versionId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Change a draft (admin)',
    description: 'Needs tax.strategy.manage (protected). Only a draft can be changed. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ID)
  @ApiBody({ type: RateVersionUpdateRequest })
  @ApiOkResponse({ type: RateVersionChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale or tax.rate-version-state' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  change(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('versionId') versionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.#answer(
      'tax.update-rate-version-route',
      context,
      closedBody(request, body, ['version', ...DRAFT_FIELDS]),
      () => this.update.execute(context, { versionId, version: body.version, body }),
    );
  }

  @Post(':versionId/discard')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Discard a draft (admin)',
    description: 'Needs tax.strategy.manage (protected). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ID)
  @ApiBody({ type: RateVersionDiscardRequest })
  @ApiOkResponse({ type: RateVersionChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale or tax.rate-version-state' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  remove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('versionId') versionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.#answer(
      'tax.discard-rate-version-route',
      context,
      closedBody(request, body, ['version']),
      () => this.discard.execute(context, { versionId, version: body.version }),
    );
  }

  @Post(':versionId/schedule')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Schedule a draft (admin)',
    description:
      'Needs tax.strategy.manage (protected), a reason and a fresh two-step code given for the ' +
      "version's `subject` (action tax.rate-version.schedule). From its start on new orders take " +
      'its rates; placed orders keep theirs. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ID)
  @ApiBody({ type: RateVersionScheduleRequest })
  @ApiOkResponse({ type: RateVersionChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'conflict.stale (the draft or the version it follows changed), tax.rate-version-state, ' +
      'tax.rate-version-start-passed, tax.rate-version-start-taken, tax.second-admin-required or ' +
      'tax.second-admin-waiting',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  plan(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('versionId') versionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.#answer(
      'tax.schedule-rate-version-route',
      context,
      closedBody(request, body, ['version', 'reason', 'followsId']),
      () =>
        this.schedule.execute(context, {
          versionId,
          version: body.version,
          reason: body.reason,
          followsId: body.followsId,
        }),
    );
  }

  @Post(':versionId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Cancel a scheduled version before its start (admin)',
    description:
      'Needs tax.strategy.manage (protected), a reason and a fresh two-step code given for the ' +
      "version's `subject` (action tax.rate-version.cancel). Audited.",
  })
  @ApiHeader(CSRF)
  @ApiParam(ID)
  @ApiBody({ type: RateVersionCancelRequest })
  @ApiOkResponse({ type: RateVersionChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'conflict.stale, tax.rate-version-state or tax.rate-version-started',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  revoke(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('versionId') versionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.#answer(
      'tax.cancel-rate-version-route',
      context,
      closedBody(request, body, ['version', 'reason']),
      () => this.cancel.execute(context, { versionId, version: body.version, reason: body.reason }),
    );
  }

  /** Runs the use case unless the body was refused, logs the outcome by code and maps a refusal. */
  async #answer<T>(
    msg: string,
    context: CallContext,
    refused: HttpException | null,
    run: () => Promise<Result<T, RateVersionFailure | { readonly code: string }>>,
  ): Promise<T> {
    if (refused !== null) throw refused;
    const result = await run();
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
