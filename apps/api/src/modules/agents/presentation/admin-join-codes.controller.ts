import { Body, Controller, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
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
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientOriginOf } from '../../../platform/rate-limit/client-origin';
import { IssueJoinCode } from '../application/use-cases/issue-join-code.use-case';
import { RevokeJoinCode } from '../application/use-cases/revoke-join-code.use-case';
import { AGENTS_JOIN_CODE_ISSUE_STEP_UP } from '../contracts/step-up';
import { closedBody, fail, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };

export class IssueJoinCodeRequest {
  @ApiProperty({ description: 'The address the agent invitation is sent to' })
  email!: string;
  @ApiPropertyOptional({
    type: 'integer',
    minimum: 0,
    nullable: true,
    description:
      'The rate the agent starts on, in basis points (1000 = 10 %), at most the settings maximum; ' +
      'absent or null: the settings default at the join',
  })
  startingRateBps?: number | null;
  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    nullable: true,
    description:
      'Hours the code works, at most the settings longest; absent or null: the settings default. ' +
      'Never past the Market agent invitation lifetime.',
  })
  expiresInHours?: number | null;
}

export class IssuedJoinCodeBody {
  @ApiProperty({ format: 'uuid' }) codeId!: string;
  @ApiProperty({ format: 'uuid' }) invitationId!: string;
  @ApiProperty({
    example: '7K3M-Q9RT-2HXW',
    description:
      'The join code, shown this once and never again: give it to the agent apart from the ' +
      'invitation mail',
  })
  code!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
  @ApiProperty({ type: 'integer', nullable: true }) startingRateBps!: number | null;
}

export class RevokedJoinCodeBody {
  @ApiProperty({ format: 'uuid' }) codeId!: string;
  @ApiProperty({
    description: 'False when the invitation was no longer pending (accepted, revoked or purged)',
  })
  invitationRevoked!: boolean;
}

/** Ids and codes only: never the code or the address. */
function logRoute(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * Agents › join codes (ADR-0045 decision 3; agents phase 2 B1, part 3a). Admin only; refused in an
 * acting-as session. The screen comes with phase 4 D1.
 */
@ApiTags('agents')
@RoutePopulation('admin')
@ReadsSession()
@Controller('agents/admin/join-codes')
export class AdminJoinCodesController {
  readonly #logger = new Logger('AdminJoinCodesController');

  constructor(
    private readonly issueCode: IssueJoinCode,
    private readonly revokeCode: RevokeJoinCode,
  ) {}

  @Post()
  @HttpCode(200)
  @RequiresStepUp(AGENTS_JOIN_CODE_ISSUE_STEP_UP)
  @ApiOperation({
    summary: 'Issue a join code for one email, with its agent invitation (senior admin)',
    description:
      'Needs the protected agents.codes.issue and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for agents.join-code.issue; without it 403 ' +
      'second-factor.required with details.actionKey); refused in an acting-as session and while ' +
      'Settings › Marketing › Agents is off (409 agents.disabled). The answer holds the code once ' +
      '(XXXX-XXXX-XXXX); only its HMAC is kept. identity mails the invitation link to the address; ' +
      'the agent needs both to join. One open code per address (409 agents.code-open: revoke it ' +
      'first). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: IssueJoinCodeRequest })
  @ApiOkResponse({ type: IssuedJoinCodeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
      'second-factor.enrolment-required',
  })
  @ApiConflictResponse({
    ...ERROR,
    description: 'agents.disabled, agents.code-open or agents.account-exists',
  })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description:
      'request.throttled (details.retryAfterSeconds, Retry-After): the invitation mail counters ' +
      'of the address or the client are used up',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable (no agents key or no agent invitation lifetime)',
  })
  async issue(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<IssuedJoinCodeBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['email', 'startingRateBps', 'expiresInHours']);
    if (invalid !== null) throw invalid;
    const origin = clientOriginOf(clientAddressFrom(request));
    if (origin === null) throw fail(503, 'access.unavailable');
    const { email, startingRateBps, expiresInHours } = body as Record<string, unknown>;
    const result = await this.issueCode.execute(context, {
      email,
      startingRateBps,
      expiresInHours,
      origin,
    });
    logRoute(
      this.#logger,
      'agents.issue-join-code-route',
      context,
      result.ok ? 'issued' : result.error.code,
    );
    if (!result.ok) {
      if (result.error.code === 'request.throttled') {
        response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
      }
      throw refusal(result.error, context, this.#logger);
    }
    const issued = result.value;
    return {
      codeId: issued.codeId,
      invitationId: issued.invitationId,
      code: issued.code,
      expiresAt: issued.expiresAt.toString(),
      startingRateBps: issued.startingRateBps,
    };
  }

  @Post(':codeId/revoke')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Revoke a join code and its agent invitation (senior admin)',
    description:
      'Needs the protected agents.codes.issue; no two-step code (it takes access away); refused ' +
      'in an acting-as session; allowed while the module is off. The code is revoked first, then ' +
      'its invitation (invitationRevoked false when that was no longer pending). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'codeId', format: 'uuid' })
  @ApiOkResponse({ type: RevokedJoinCodeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'agents.code-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'agents.code-closed' })
  async revoke(
    @Call() context: CallContext,
    @Param('codeId') codeId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RevokedJoinCodeBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.revokeCode.execute(context, { codeId });
    logRoute(
      this.#logger,
      'agents.revoke-join-code-route',
      context,
      result.ok ? 'revoked' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { codeId: result.value.codeId, invitationRevoked: result.value.invitationRevoked };
  }
}
