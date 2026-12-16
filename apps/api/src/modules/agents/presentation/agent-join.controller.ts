import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { clientOriginOf } from '../../../platform/rate-limit/client-origin';
import { CompleteAgentJoin } from '../application/use-cases/complete-agent-join.use-case';
import { RedeemAgentJoin } from '../application/use-cases/redeem-agent-join.use-case';
import { StartAgentJoin } from '../application/use-cases/start-agent-join.use-case';
import { closedBody, fail, refusal } from './http-answers';

const ERROR = { type: Object };
const JOIN_REFUSALS =
  'validation.failed (details.fields), agents.code-rejected (one answer for every cause about ' +
  'the link or the code), password.rejected (details.rule), invitation.enrolment-expired or ' +
  'second-factor.invalid';

export class StartAgentJoinRequest {
  @ApiProperty({ description: "The token from the invitation link's fragment" }) token!: string;
  @ApiProperty({ example: '7K3M-Q9RT-2HXW', description: 'The join code the admin gave' })
  code!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty() password!: string;
  @ApiProperty({ description: "The Market's business identifier (its scheme, such as an ABN)" })
  identifier!: string;
}

export class AgentJoinStartedBody {
  @ApiProperty({ description: 'The authenticator secret, base32' }) secret!: string;
  @ApiProperty() otpauthUri!: string;
  @ApiProperty() tag!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
}

export class CompleteAgentJoinRequest extends StartAgentJoinRequest {
  @ApiProperty({ description: 'The agent declares tax registration (such as GST)' })
  taxRegistered!: boolean;
  @ApiProperty({ example: 'Australia/Brisbane', description: 'IANA zone, for display' })
  timeZone!: string;
  @ApiProperty() secret!: string;
  @ApiProperty() tag!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
  @ApiProperty({ description: 'The first code of the authenticator app' }) totpCode!: string;
}

export class AgentJoinedBody {
  @ApiProperty({ type: [String], description: 'Ten recovery codes, shown this once' })
  recoveryCodes!: string[];
  @ApiProperty({
    description:
      'False when the account is open but the agent profile is not written yet: sign in and ' +
      'finish with POST agents/me/redeem',
  })
  agentReady!: boolean;
}

export class RedeemAgentJoinRequest {
  @ApiProperty() identifier!: string;
  @ApiProperty() taxRegistered!: boolean;
  @ApiProperty() timeZone!: string;
}

export class RedeemedAgentJoinBody {
  @ApiProperty({ format: 'uuid' }) agentId!: string;
}

/** The client's origin key, or the 503 every agents route answers without one. */
function originOf(request: Request): string {
  const origin = clientOriginOf(clientAddressFrom(request));
  if (origin === null) throw fail(503, 'access.unavailable');
  return origin;
}

/**
 * The agent join over HTTP (ADR-0045 decisions 3, 4 and 7; agents phase 2 B1, part 3b), on the
 * agent portal's host: population `agent`, so an unsafe request needs the agent `Origin` and
 * `Sec-Fetch-Site`. Thin adapters, one use case each, JSON only, a closed body.
 *
 * - `POST join/start` and `POST join/complete` (anonymous, class `anonymous-identity`): the link
 *   token and the join code are the credentials; no session is read or opened.
 * - `POST me/redeem` (rule `agent-self`, reads the agent session): an agent account whose join was
 *   interrupted finishes it.
 *
 * Every route logs its outcome code with the correlation id; never the token, a code, the
 * password, the name, the address or the identifier. The portal's join pages come with phase 5 E.
 */
@ApiTags('agents')
@RoutePopulation('agent')
@Controller('agents')
export class AgentJoinController {
  readonly #logger = new Logger('AgentJoinController');

  constructor(
    private readonly startAgentJoin: StartAgentJoin,
    private readonly completeAgentJoin: CompleteAgentJoin,
    private readonly redeemAgentJoin: RedeemAgentJoin,
  ) {}

  @Post('join/start')
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({
    summary: 'Start an agent join: the link token and the join code, then the app secret',
    description:
      'The token of the invitation link, the join code, the name, the password and the ' +
      "Market's business identifier. A right code answers a new authenticator secret (15 " +
      'minutes); nothing is stored. A wrong code counts on the code (dead after 5). Every ' +
      'refusal about the link or the code is agents.code-rejected.',
  })
  @ApiBody({ type: StartAgentJoinRequest })
  @ApiOkResponse({ type: AgentJoinStartedBody })
  @ApiBadRequestResponse({ ...ERROR, description: JOIN_REFUSALS })
  @ApiForbiddenResponse({ ...ERROR, description: 'request.csrf (a refused origin)' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async start(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AgentJoinStartedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, [
      'token',
      'code',
      'displayName',
      'password',
      'identifier',
    ]);
    if (invalid !== null) throw invalid;
    const fields = body as Record<string, unknown>;
    const result = await this.startAgentJoin.execute(context, {
      token: fields.token,
      code: fields.code,
      displayName: fields.displayName,
      password: fields.password,
      identifier: fields.identifier,
      origin: originOf(request),
    });
    this.log('agents.start-join-route', context, result.ok ? 'started' : result.error.code);
    if (!result.ok) throw this.refuse(response, result.error, context);
    return { ...result.value, expiresAt: result.value.expiresAt.toString() };
  }

  @Post('join/complete')
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({
    summary: 'Complete an agent join: the account, its second factor and the agent profile',
    description:
      'The fields of join/start again, the secret, its tag and expiry, the first code of the ' +
      'app, the tax declaration and the time zone. Opens the agent account with its active ' +
      'second factor, redeems the code and writes the agent profile. Ten recovery codes, shown ' +
      'once. No session opens: the agent signs in.',
  })
  @ApiBody({ type: CompleteAgentJoinRequest })
  @ApiOkResponse({ type: AgentJoinedBody })
  @ApiBadRequestResponse({ ...ERROR, description: JOIN_REFUSALS })
  @ApiForbiddenResponse({ ...ERROR, description: 'request.csrf (a refused origin)' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description: 'request.throttled or second-factor.locked (details.retryAfterSeconds)',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'request.busy or access.unavailable' })
  async complete(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AgentJoinedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, [
      'token',
      'code',
      'displayName',
      'password',
      'identifier',
      'taxRegistered',
      'timeZone',
      'secret',
      'tag',
      'expiresAt',
      'totpCode',
    ]);
    if (invalid !== null) throw invalid;
    const fields = body as Record<string, unknown>;
    const result = await this.completeAgentJoin.execute(context, {
      token: fields.token,
      code: fields.code,
      displayName: fields.displayName,
      password: fields.password,
      identifier: fields.identifier,
      taxRegistered: fields.taxRegistered,
      timeZone: fields.timeZone,
      secret: fields.secret,
      tag: fields.tag,
      expiresAt: fields.expiresAt,
      totpCode: fields.totpCode,
      origin: originOf(request),
    });
    this.log('agents.complete-join-route', context, result.ok ? 'joined' : result.error.code);
    if (!result.ok) throw this.refuse(response, result.error, context);
    return {
      recoveryCodes: [...result.value.recoveryCodes],
      agentReady: result.value.agentReady,
    };
  }

  @Post('me/redeem')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Finish an interrupted agent join (the signed-in agent)',
    description:
      'For an agent account whose profile was not written at the join: the code reserved for ' +
      'this account and its address are checked, the code is redeemed and the profile written. ' +
      'Refused while Settings › Marketing › Agents is off.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: RedeemAgentJoinRequest })
  @ApiOkResponse({ type: RedeemedAgentJoinBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed (details.fields) or agents.code-rejected',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'agents.already-joined or agents.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async redeem(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<RedeemedAgentJoinBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['identifier', 'taxRegistered', 'timeZone']);
    if (invalid !== null) throw invalid;
    const fields = body as Record<string, unknown>;
    const result = await this.redeemAgentJoin.execute(context, {
      identifier: fields.identifier,
      taxRegistered: fields.taxRegistered,
      timeZone: fields.timeZone,
    });
    this.log('agents.redeem-join-route', context, result.ok ? 'joined' : result.error.code);
    if (!result.ok) throw this.refuse(response, result.error, context);
    return { agentId: result.value.agentId };
  }

  private refuse(
    response: Response,
    error: { readonly code: string } & Record<string, unknown>,
    context: CallContext,
  ) {
    if (typeof error.retryAfterSeconds === 'number') {
      response.setHeader('Retry-After', String(error.retryAfterSeconds));
    }
    return refusal(error, context, this.#logger);
  }

  /** Ids and codes only. */
  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
