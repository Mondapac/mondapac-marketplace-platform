import {
  Body,
  Controller,
  Get,
  HttpException,
  Logger,
  Post,
  HttpCode,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ConfirmTeamAccessUpdate } from '../application/use-cases/confirm-team-access-update.use-case';
import { ViewTeamAccessUpdate } from '../application/use-cases/view-team-access-update.use-case';
import { ApiErrorBody } from './customer-sign-up.dto';
import { roleRefusal, roleVersionBody } from './role-editor.http';
import {
  TeamAccessConfirmedView,
  TeamAccessConfirmRequest,
  TeamAccessUpdateView,
} from './seller-team-access.dto';

const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

/**
 * "Update team access" over HTTP (seller panel upgrade 0.3; Hassan R15): what the store's default
 * roles would gain, and the Seller Owner's one confirmation. The seller is the session's (R6): no
 * route takes a seller id. Thin adapters over the use cases and their gate; each logs its outcome
 * code with the correlation id.
 */
@ApiTags('identity')
@RoutePopulation('seller')
@Controller('identity/seller')
export class SellerTeamAccessController {
  readonly #logger = new Logger('SellerTeamAccessController');

  constructor(
    private readonly viewTeamAccessUpdate: ViewTeamAccessUpdate,
    private readonly confirmTeamAccessUpdate: ConfirmTeamAccessUpdate,
  ) {}

  @Get('team-access-update')
  @ReadsSession()
  @ApiOperation({
    summary: 'See the team access update that waits for you',
    description:
      'Only the Seller Owner. The permissions the ready-made roles of your shop would gain, per ' +
      'role, with the number of members who hold it; `pending` is null when nothing waits. Not ' +
      'cached.',
  })
  @ApiOkResponse({ type: TeamAccessUpdateView })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TeamAccessUpdateView> {
    const result = await this.viewTeamAccessUpdate.execute(context, {});
    response.setHeader('Cache-Control', 'no-store');
    if (!result.ok)
      return this.settle<TeamAccessUpdateView>('view', context, roleRefusal(result.error));
    const { pending } = result.value;
    return this.settle('view', context, {
      pending:
        pending === null
          ? null
          : {
              revision: pending.revision,
              roles: pending.roles.map((role) => ({
                roleId: role.roleId,
                seedCode: role.seedCode,
                members: role.members,
                addedKeys: [...role.addedKeys],
              })),
            },
    });
  }

  @Post('team-access-update')
  @HttpCode(200)
  @RequiresStepUp('identity.team.change-role')
  @ReadsSession()
  @ApiOperation({
    summary: 'Confirm the team access update of your shop',
    description:
      'Only the Seller Owner, with a fresh two-step code. `revision` is the one you read; when ' +
      'the list has grown since, nothing is written (team-access.changed). Members see the ' +
      'change at once; custom roles never change. A second confirmation answers ' +
      'team-access.already-confirmed and writes nothing.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: TeamAccessConfirmRequest })
  @ApiOkResponse({ type: TeamAccessConfirmedView })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'team-access.changed, conflict.stale or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  async confirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
  ): Promise<TeamAccessConfirmedView> {
    const revision = roleVersionBody(request, body, 'revision');
    if (revision instanceof HttpException) {
      return this.settle<TeamAccessConfirmedView>('confirm', context, revision);
    }
    const result = await this.confirmTeamAccessUpdate.execute(context, { revision });
    return this.settle('confirm', context, result.ok ? result.value : roleRefusal(result.error));
  }

  private settle<T extends object>(
    operation: 'view' | 'confirm',
    context: CallContext,
    outcome: T | HttpException,
  ): T {
    this.#logger.log({
      msg: `identity.seller-team-access-${operation}`,
      outcome:
        outcome instanceof HttpException
          ? (outcome.getResponse() as { code: string }).code
          : ((outcome as { code?: string }).code ?? 'ok'),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
