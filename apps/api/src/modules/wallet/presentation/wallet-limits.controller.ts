import { Body, Controller, Get, Header, HttpCode, Logger, Param, Post, Req } from '@nestjs/common';
import type { HttpException } from '@nestjs/common';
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
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import type { AccessDenied } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { limitHistoryBody, limitsBody, type LimitFailure } from '../../../platform/dated-limits';
import { ApproveWalletLimit } from '../application/use-cases/approve-wallet-limit.use-case';
import { CancelWalletLimit } from '../application/use-cases/cancel-wallet-limit.use-case';
import { ChangeWalletLimit } from '../application/use-cases/change-wallet-limit.use-case';
import { ViewWalletLimitHistory } from '../application/use-cases/view-wallet-limit-history.use-case';
import { ViewWalletLimits } from '../application/use-cases/view-wallet-limits.use-case';
import { closedBody, refusal } from './http-answers';
import {
  CancelWalletLimitRequest,
  ChangeWalletLimitRequest,
  WalletLimitHistoryBody,
  WalletLimitsBody,
} from './wallet-limits.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ID = { name: 'changeId', format: 'uuid' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const CODE = {
  ...ERROR,
  description:
    'access.denied, request.csrf, second-factor.required or second-factor.enrolment-required ' +
    '(details.actionKey)',
};
const NOT_FOUND = { ...ERROR, description: 'limit.not-found' };
const UNAVAILABLE = { ...ERROR, description: 'access.unavailable' };

/**
 * The wallet's numbers, for admins (commission, payouts and money settings, PR 6). Every change takes a
 * reason and a two-step code given for exactly that change. Thin adapters over the use cases.
 */
@ApiTags('wallet')
@RoutePopulation('admin')
@ReadsSession()
@Controller('wallet/admin/limits')
export class AdminWalletLimitsController {
  readonly #logger = new Logger('AdminWalletLimitsController');

  constructor(
    private readonly view: ViewWalletLimits,
    private readonly history: ViewWalletLimitHistory,
    private readonly change: ChangeWalletLimit,
    private readonly approve: ApproveWalletLimit,
    private readonly cancel: CancelWalletLimit,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "The wallet's numbers (admin)",
    description:
      'Needs wallet.settings.view. For each number: the amount in force, its lowest and highest ' +
      'value, and the change that waits for its start or for a second admin.',
  })
  @ApiOkResponse({ type: WalletLimitsBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async get(@Call() context: CallContext) {
    return limitsBody(
      await this.#answer('wallet.view-limits-route', context, null, () =>
        this.view.execute(context, {}),
      ),
    );
  }

  @Get('history')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "The latest changes of the wallet's numbers (admin)",
    description:
      'Needs wallet.settings.view. The newest 100, the cancelled ones included: the number, the ' +
      'reason, who asked, approved and cancelled (display names, never an email) and when.',
  })
  @ApiOkResponse({ type: WalletLimitHistoryBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async changes(@Call() context: CallContext) {
    return limitHistoryBody(
      await this.#answer('wallet.view-limit-history-route', context, null, () =>
        this.history.execute(context, {}),
      ),
    );
  }

  @Post()
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Change a number of the wallet (admin)',
    description:
      'Needs wallet.limits.manage (protected), a reason and a fresh two-step code for ' +
      'wallet.limit.change, given for the subject `<setting>:<amount>:<followsId or file>`. A change ' +
      'that raises a risk starts 72 hours later, any other one at once; a higher cap of the credit an ' +
      'admin gives waits for a second admin first. Refused in an acting-as session. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeWalletLimitRequest })
  @ApiNoContentResponse()
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'conflict.stale (another change is in force), limit.pending (one already waits), ' +
      'limit.second-admin-missing or limit.second-admin-waiting',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async ask(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<void> {
    await this.#answer(
      'wallet.change-limit-route',
      context,
      closedBody(request, body, ['setting', 'amount', 'followsId', 'reason']),
      () =>
        this.change.execute(context, {
          setting: body.setting,
          amount: body.amount,
          followsId: body.followsId,
          reason: body.reason,
        }),
    );
  }

  @Post(':changeId/approve')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Approve a change as the second admin (admin)',
    description:
      'Needs wallet.limits.manage (protected) and a fresh two-step code for wallet.limit.approve, ' +
      'given for the id of the change. Never the admin who asked. Its 72 hours start now. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ID)
  @ApiNoContentResponse()
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'conflict.stale (already decided), limit.second-admin-required or limit.second-admin-waiting',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async second(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('changeId') id: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.#answer('wallet.approve-limit-route', context, closedBody(request, body), () =>
      this.approve.execute(context, { id }),
    );
  }

  @Post(':changeId/cancel')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Cancel a change before its start (admin)',
    description:
      'Needs wallet.limits.manage (protected), a reason and a fresh two-step code for ' +
      'wallet.limit.cancel, given for the id of the change. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ID)
  @ApiBody({ type: CancelWalletLimitRequest })
  @ApiNoContentResponse()
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale or limit.started' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async withdraw(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('changeId') id: string,
    @Body() body: Record<string, unknown>,
  ): Promise<void> {
    await this.#answer(
      'wallet.cancel-limit-route',
      context,
      closedBody(request, body, ['reason']),
      () => this.cancel.execute(context, { id, reason: body.reason }),
    );
  }

  /** Runs a use case behind the body check, logs the outcome and turns a refusal into its status. */
  async #answer<T>(
    msg: string,
    context: CallContext,
    invalid: HttpException | null,
    run: () => Promise<Result<T, LimitFailure | AccessDenied>>,
  ): Promise<T> {
    if (invalid !== null) throw invalid;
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
