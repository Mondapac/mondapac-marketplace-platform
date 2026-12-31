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
  ApiTooManyRequestsResponse,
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
import { ApplyConnectionDraft } from '../application/use-cases/apply-connection-draft.use-case';
import { ConfirmConnectionAccount } from '../application/use-cases/confirm-connection-account.use-case';
import { DraftConnection } from '../application/use-cases/draft-connection.use-case';
import { MarkConnectionLeaked } from '../application/use-cases/mark-connection-leaked.use-case';
import { RemoveConnection } from '../application/use-cases/remove-connection.use-case';
import { RestoreConnection } from '../application/use-cases/restore-connection.use-case';
import { TestConnection } from '../application/use-cases/test-connection.use-case';
import { ViewConnectionHistory } from '../application/use-cases/view-connection-history.use-case';
import { ViewConnections } from '../application/use-cases/view-connections.use-case';
import {
  ChangedConnectionBody,
  ConnectionCommandRequest,
  ConnectionHistoryBody,
  connectionHistoryBody,
  ConnectionsBody,
  connectionsBody,
  DraftConnectionRequest,
  DraftedConnectionBody,
  RestoreConnectionRequest,
  TestedConnectionBody,
  draftedConnectionBody,
} from './connections.dto';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const SERVICE = {
  name: 'service',
  description: 'The code of the outside service, e.g. abn-lookup',
};
const DRAFT = { name: 'draftId', format: 'uuid' };
const ERROR = { type: Object };
const INVALID = {
  ...ERROR,
  description: 'validation.failed (details.fields: field codes, never a value)',
};
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = {
  ...ERROR,
  description: 'access.denied, request.csrf or second-factor.required (details.actionKey)',
};
const NOT_FOUND = { ...ERROR, description: 'settings.connection-not-found' };
const UNAVAILABLE = {
  ...ERROR,
  description: 'access.unavailable or settings.connections-unavailable (the key service)',
};
const TESTS_USED_UP = {
  ...ERROR,
  description: 'settings.connection-tests-used-up (details.retryAfterSeconds)',
};
const STEP_UP =
  'Needs settings.connections.manage (protected) and a fresh two-step code given for the ' +
  "service's `subjects` value of this action (action settings.connections.change); refused in an " +
  'acting-as session. Audited, and the other admins of the page get a notice.';

/**
 * Settings > Connections (ADR-0080): the keys of outside services, for admins. Thin adapters: each use
 * case does its work behind its gate. No answer and no log line holds a value.
 */
@ApiTags('settings')
@RoutePopulation('admin')
@ReadsSession()
@Controller('settings/admin/connections')
export class AdminConnectionsController {
  readonly #logger = new Logger('AdminConnectionsController');

  constructor(
    private readonly viewAll: ViewConnections,
    private readonly viewHistory: ViewConnectionHistory,
    private readonly draftValues: DraftConnection,
    private readonly applyDraft: ApplyConnectionDraft,
    private readonly restoreService: RestoreConnection,
    private readonly removeService: RemoveConnection,
    private readonly markLeaked: MarkConnectionLeaked,
    private readonly testValues: TestConnection,
    private readonly confirmAccount: ConfirmConnectionAccount,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The Connections page (admin)',
    description:
      'Needs settings.connections.view. Each outside service, where its values come from and the ' +
      'last four characters where they may be shown. Only a `public` value is given whole.',
  })
  @ApiOkResponse({ type: ConnectionsBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(@Call() context: CallContext): Promise<ConnectionsBody> {
    return connectionsBody(
      await this.#answer('settings.view-connections-route', context, null, () =>
        this.viewAll.execute(context, {}),
      ),
    );
  }

  @Get(':service/history')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The last 50 changes of one connection (admin)',
    description: 'Needs settings.connections.view. The newest first; never a value.',
  })
  @ApiParam(SERVICE)
  @ApiOkResponse({ type: ConnectionHistoryBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async history(
    @Call() context: CallContext,
    @Param('service') service: string,
  ): Promise<ConnectionHistoryBody> {
    return connectionHistoryBody(
      await this.#answer('settings.view-connection-history-route', context, null, () =>
        this.viewHistory.execute(context, { service }),
      ),
    );
  }

  @Post(':service/test')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Ask the outside service whether it accepts the key in use (admin)',
    description:
      'Needs settings.connections.manage (protected); refused in an acting-as session. One harmless ' +
      'request to a fixed address; it changes nothing but the last check on the page. At most 10 ' +
      'tests an hour per admin and service, 30 per service, saves and restores included.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SERVICE)
  @ApiOkResponse({ type: TestedConnectionBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'settings.connection-nothing-to-test or settings.connection-not-testable',
  })
  @ApiTooManyRequestsResponse(TESTS_USED_UP)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  test(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('service') service: string,
    @Body() body: unknown,
  ): Promise<TestedConnectionBody> {
    return this.#answer(
      'settings.test-connection-route',
      context,
      closedBody(request, body, []),
      () => this.testValues.execute(context, { service }),
    );
  }

  @Post(':service/drafts')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Enter the values of a connection (admin)',
    description:
      'Needs settings.connections.manage (protected); refused in an acting-as session. The values ' +
      'are tested first: what the service refuses is not stored. They are sealed and wait 15 ' +
      'minutes for the two-step code of `subject`; nothing is in force yet. ' +
      'It ends the open draft of the same service. Audited without the values.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SERVICE)
  @ApiBody({ type: DraftConnectionRequest })
  @ApiCreatedResponse({ type: DraftedConnectionBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'settings.conflict, settings.connections-no-key-store, settings.connection-high-risk (this ' +
      'server may not keep such a key), settings.connection-shared-by-markets, ' +
      'settings.connection-account-not-set (the server does not say which account is ours), ' +
      'settings.connection-server-only (the keys are set on the server only), ' +
      'settings.connection-refused or settings.connection-no-answer (send acceptUnchecked to go ' +
      'on, unless the service has mustAnswer)',
  })
  @ApiTooManyRequestsResponse(TESTS_USED_UP)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async draft(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('service') service: string,
    @Body() body: Record<string, unknown>,
  ): Promise<DraftedConnectionBody> {
    return draftedConnectionBody(
      await this.#answer(
        'settings.draft-connection-route',
        context,
        closedBody(request, body, ['values', 'expectedVersion', 'acceptUnchecked']),
        () =>
          this.draftValues.execute(context, {
            service,
            values: body.values,
            expectedVersion: body.expectedVersion,
            acceptUnchecked: body.acceptUnchecked,
          }),
      ),
    );
  }

  @Post('drafts/:draftId/apply')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Put entered values in force (admin)',
    description:
      "For the admin who entered them, with a fresh two-step code given for the draft's `subject` " +
      '(action settings.connections.change). The set it replaces can be restored for 24 hours. ' +
      'Every server uses the new values within 15 seconds. Audited, and the other admins of the ' +
      'page get a notice.',
  })
  @ApiHeader(CSRF)
  @ApiParam(DRAFT)
  @ApiOkResponse({ type: ChangedConnectionBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({
    ...ERROR,
    description: "settings.connection-draft-not-found (used, replaced, too old or another admin's)",
  })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  apply(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('draftId') draftId: string,
    @Body() body: unknown,
  ): Promise<ChangedConnectionBody> {
    return this.#answer(
      'settings.apply-connection-draft-route',
      context,
      closedBody(request, body, []),
      () => this.applyDraft.execute(context, { draftId }),
    );
  }

  @Post(':service/restore')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Bring back the values before the last change (admin)',
    description: `Within 24 hours of that change; restoring does not make the time longer. The values are tested first. ${STEP_UP}`,
  })
  @ApiHeader(CSRF)
  @ApiParam(SERVICE)
  @ApiBody({ type: RestoreConnectionRequest })
  @ApiOkResponse({ type: ChangedConnectionBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'settings.conflict, settings.connection-nothing-to-restore, settings.connection-refused or ' +
      'settings.connection-no-answer (send acceptUnchecked to go on)',
  })
  @ApiTooManyRequestsResponse(TESTS_USED_UP)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  restore(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('service') service: string,
    @Body() body: Record<string, unknown>,
  ): Promise<ChangedConnectionBody> {
    return this.#answer(
      'settings.restore-connection-route',
      context,
      closedBody(request, body, ['expectedVersion', 'acceptUnchecked']),
      () =>
        this.restoreService.execute(context, {
          service,
          expectedVersion: body.expectedVersion,
          acceptUnchecked: body.acceptUnchecked,
        }),
    );
  }

  @Post(':service/remove')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Remove the values of a connection (admin)',
    description:
      "The service is off on every server within 15 seconds; a value in the server's environment " +
      `stays ignored. It can be restored for 24 hours. ${STEP_UP}`,
  })
  @ApiHeader(CSRF)
  @ApiParam(SERVICE)
  @ApiBody({ type: ConnectionCommandRequest })
  @ApiOkResponse({ type: ChangedConnectionBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'settings.conflict or settings.connection-nothing-to-remove',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  remove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('service') service: string,
    @Body() body: Record<string, unknown>,
  ): Promise<ChangedConnectionBody> {
    return this.#command('settings.remove-connection-route', context, request, body, () =>
      this.removeService.execute(context, { service, expectedVersion: body.expectedVersion }),
    );
  }

  @Post(':service/leaked')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Mark a connection's key as leaked (admin)",
    description:
      'As remove, and every stored set of the service is erased at once: nothing can be restored. ' +
      `The key itself is revoked at the provider. ${STEP_UP}`,
  })
  @ApiHeader(CSRF)
  @ApiParam(SERVICE)
  @ApiBody({ type: ConnectionCommandRequest })
  @ApiOkResponse({ type: ChangedConnectionBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'settings.conflict or settings.connection-nothing-to-remove',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  leaked(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('service') service: string,
    @Body() body: Record<string, unknown>,
  ): Promise<ChangedConnectionBody> {
    return this.#command('settings.mark-connection-leaked-route', context, request, body, () =>
      this.markLeaked.execute(context, { service, expectedVersion: body.expectedVersion }),
    );
  }

  @Post(':service/confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Confirm that a connection's key belongs to Mondapac's own account (admin)",
    description:
      'For the services that ask for it (`needsAccount`): until then the service cannot use the ' +
      `key, and every new key asks again. It switches nothing on. ${STEP_UP}`,
  })
  @ApiHeader(CSRF)
  @ApiParam(SERVICE)
  @ApiBody({ type: ConnectionCommandRequest })
  @ApiOkResponse({ type: ChangedConnectionBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'settings.conflict, settings.connection-nothing-to-confirm or settings.connection-not-offered',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  confirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('service') service: string,
    @Body() body: Record<string, unknown>,
  ): Promise<ChangedConnectionBody> {
    return this.#command('settings.confirm-connection-account-route', context, request, body, () =>
      this.confirmAccount.execute(context, { service, expectedVersion: body.expectedVersion }),
    );
  }

  #command<T>(
    msg: string,
    context: CallContext,
    request: Request,
    body: Record<string, unknown>,
    run: () => Promise<Result<T, { readonly code: string }>>,
  ): Promise<T> {
    return this.#answer(msg, context, closedBody(request, body, ['expectedVersion']), run);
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
