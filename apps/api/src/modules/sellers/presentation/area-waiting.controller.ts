import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Req,
  Res,
  type Type,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientOriginOf } from '../../../platform/rate-limit/client-origin';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ConfirmAreaWaiting } from '../application/use-cases/confirm-area-waiting.use-case';
import { LeaveAreaWaiting } from '../application/use-cases/leave-area-waiting.use-case';
import { ViewAreaWaiting } from '../application/use-cases/view-area-waiting.use-case';
import { RequestAreaWaiting } from '../application/use-cases/request-area-waiting.use-case';
import { AREA_WAITING_CONSENT_VERSIONS } from '../domain/area-waiting';
import { SellersErrorBody } from './my-file.dto';

export class AreaWaitingRequestBody {
  @ApiProperty({ maxLength: 254 })
  email!: string;

  @ApiProperty({ description: "A postcode of the Market's format, in an area that is not open" })
  postcode!: string;

  @ApiProperty({
    enum: [...AREA_WAITING_CONSENT_VERSIONS],
    description: 'The version of the text the person agreed to',
  })
  consentVersion!: string;
}

export class AreaWaitingRequestedBody {
  @ApiProperty({
    enum: ['accepted', 'open'],
    description:
      '`accepted`: the address gets a mail with a link to confirm it; the same whether or not the ' +
      'address is on the list already. `open`: the area takes sellers now, nothing was stored.',
  })
  answer!: 'accepted' | 'open';
}

export class AreaWaitingLinkRequest {
  @ApiProperty({ description: "The token of the mailed link's fragment" })
  token!: string;
}

export class AreaWaitingLinkBody {
  @ApiProperty({
    enum: ['waiting', 'on-list', 'gone'],
    description:
      '`waiting`: the address is not confirmed yet. `on-list`: it is on the waiting list. `gone`: ' +
      'the link is over, was used up or was never made; the answer does not say which.',
  })
  state!: 'waiting' | 'on-list' | 'gone';

  @ApiPropertyOptional()
  postcode?: string;
}

export class AreaWaitingLeftBody {
  @ApiProperty({ description: 'Always true: the entry of this link is not on the list any more' })
  left!: true;
}

type Failure = { readonly code: string } & Record<string, unknown>;
type ErrorResponse = (options: { type: Type; description: string }) => MethodDecorator;
const ERRORS: readonly (readonly [ErrorResponse, string])[] = [
  [ApiBadRequestResponse, 'validation.failed (details.fields)'],
  [ApiForbiddenResponse, 'request.csrf (a refused origin)'],
  [ApiUnsupportedMediaTypeResponse, 'Not application/json'],
  [ApiTooManyRequestsResponse, 'request.throttled'],
  [ApiServiceUnavailableResponse, 'sellers.unavailable'],
];
/** What each of the four routes may answer besides its result. */
const ApiErrors = (): MethodDecorator => (target, key, descriptor) => {
  for (const [decorate, description] of ERRORS) {
    decorate({ type: SellersErrorBody, description })(target, key, descriptor);
  }
};

/**
 * The waiting list of areas that take no sellers yet (seller sign-up journey PR 1.4), for the sell page
 * and the page its mails open. No session is read. Unsafe requests, so their Origin must be on the
 * storefront's allow-list, and they count in the strict per-origin class of anonymous mail routes. The
 * token of a link comes in the body: never in a URL and never in a log. No answer is cached.
 */
@ApiTags('sellers')
@RateLimit('anonymous-identity')
@RoutePopulation('customer')
@Controller('sellers/area-waiting-list')
export class AreaWaitingController {
  readonly #logger = new Logger('AreaWaitingController');

  constructor(
    private readonly requestPlace: RequestAreaWaiting,
    private readonly view: ViewAreaWaiting,
    private readonly confirm: ConfirmAreaWaiting,
    private readonly leave: LeaveAreaWaiting,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ask to be mailed when Mondapac takes sellers at a postcode (public)',
    description:
      'Mails a link that confirms the address within 48 hours. Capped per place, address and Market.',
  })
  @ApiBody({ type: AreaWaitingRequestBody })
  @ApiOkResponse({ type: AreaWaitingRequestedBody })
  @ApiErrors()
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AreaWaitingRequestedBody> {
    const { email, postcode, consentVersion } = this.#body(response, request, body, [
      'email',
      'postcode',
      'consentVersion',
    ]);
    const origin = clientOriginOf(clientAddressFrom(request));
    if (origin === null) throw fail(503, 'sellers.unavailable');
    const result = await this.requestPlace.execute(context, {
      ...{ email, postcode, consentVersion, origin },
    });
    return { answer: this.#settle('request', context, response, result) };
  }

  @Post('link')
  @HttpCode(200)
  @ApiOperation({ summary: 'What the link of a waiting-list mail is for now; changes nothing' })
  @ApiBody({ type: AreaWaitingLinkRequest })
  @ApiOkResponse({ type: AreaWaitingLinkBody })
  @ApiErrors()
  async link(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AreaWaitingLinkBody> {
    const { token } = this.#body(response, request, body, ['token']);
    return this.#settle('link', context, response, await this.view.execute(context, { token }));
  }

  @Post('confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirm the address of the link, which puts it on the waiting list',
    description: 'Pressing twice answers the same. An older place of the same address goes.',
  })
  @ApiBody({ type: AreaWaitingLinkRequest })
  @ApiOkResponse({ type: AreaWaitingLinkBody })
  @ApiErrors()
  async confirmed(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AreaWaitingLinkBody> {
    const { token } = this.#body(response, request, body, ['token']);
    const result = await this.confirm.execute(context, { token });
    return this.#settle('confirm', context, response, result);
  }

  @Post('leave')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take the address of the link off the waiting list and delete it' })
  @ApiBody({ type: AreaWaitingLinkRequest })
  @ApiOkResponse({ type: AreaWaitingLeftBody })
  @ApiErrors()
  async left(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AreaWaitingLeftBody> {
    const { token } = this.#body(response, request, body, ['token']);
    const result = await this.leave.execute(context, { token });
    return this.#settle('leave', context, response, result);
  }

  /** A closed JSON object of the allowed keys; their values are the use case's to judge. */
  #body(
    response: Response,
    request: Request,
    body: unknown,
    allowed: readonly string[],
  ): Readonly<Record<string, unknown>> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
    if (!isObject || Object.keys(body).some((key) => !allowed.includes(key))) {
      throw fail(400, 'validation.failed', { fields: [{ path: '', code: 'shape' }] });
    }
    return body as Record<string, unknown>;
  }

  #settle<T>(
    route: string,
    context: CallContext,
    response: Response,
    result: Result<T, Failure>,
  ): T {
    this.#logger.log({
      msg: `sellers.area-waiting-${route}-route`,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (result.ok) return result.value;
    const { code, fields, retryAfterSeconds } = result.error;
    if (code === 'validation.failed') throw fail(400, code, { fields });
    if (code === 'request.throttled') {
      response.setHeader('Retry-After', String(retryAfterSeconds));
      throw fail(429, code, { retryAfterSeconds });
    }
    throw fail(ACCESS_DENIED_STATUS[code as keyof typeof ACCESS_DENIED_STATUS] ?? 503, code);
  }
}

const fail = (status: number, code: string, details?: object): HttpException =>
  new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
