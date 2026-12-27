import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { FindMailBlock } from '../application/use-cases/find-mail-block.use-case';
import { ReleaseMailBlock } from '../application/use-cases/release-mail-block.use-case';
import { TestEmailSending } from '../application/use-cases/test-email-sending.use-case';
import { closedBody, refusal } from './http-answers';
import {
  EmailSendingTestedBody,
  MailBlockBody,
  mailBlockBody,
  MailBlockReleasedBody,
  MailBlockRequest,
} from './mail-delivery.dto';

const ERROR = { type: Object };
const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const REFUSED = { ...ERROR, description: 'access.denied or request.csrf' };
const LIMIT = { ...ERROR, description: 'notifications.mail-delivery-limit (details.retryAt)' };
const NO_KEY = { ...ERROR, description: 'notifications.mail-blocks-unavailable' };

/** Settings › Email sending: the test, and the addresses that get no mail. */
@ApiTags('notifications')
@RoutePopulation('admin')
@ReadsSession()
@Controller('notifications/admin/email-sending')
export class AdminMailDeliveryController {
  readonly #logger = new Logger('AdminMailDeliveryController');

  constructor(
    private readonly testing: TestEmailSending,
    private readonly found: FindMailBlock,
    private readonly released: ReleaseMailBlock,
  ) {}

  @Post('test')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Send a test through Amazon SES to your own address (admin)',
    description:
      'Needs settings.connections.manage (protected). Goes to the confirmed address of the signed-in ' +
      'admin and to nobody else, also while sending through Amazon SES is off. Five an hour for one ' +
      'admin, ten for the Market. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: EmailSendingTestedBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  @ApiConflictResponse({
    ...ERROR,
    description: 'notifications.mail-text-test-no-address: your own address is not confirmed',
  })
  @ApiTooManyRequestsResponse(LIMIT)
  async test(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<EmailSendingTestedBody> {
    const result = await this.testing.execute(context, {});
    return this.#answer('test-email-sending-route', context, response, result);
  }

  @Post('blocked-address')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Whether an address gets no mail, and why (admin)',
    description:
      'Needs notifications.mail-block.manage (protected). By the whole address; there is no list, ' +
      'because only a one-way mark is kept. A POST, so that the address is in no web address or log. ' +
      'Thirty an hour. Audited without the address.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: MailBlockRequest })
  @ApiOkResponse({ type: MailBlockBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  @ApiTooManyRequestsResponse(LIMIT)
  @ApiServiceUnavailableResponse(NO_KEY)
  async find(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<MailBlockBody> {
    const address = this.#address(request, response, body);
    const result = await this.found.execute(context, { address });
    return mailBlockBody(this.#answer('find-mail-block-route', context, response, result));
  }

  @Post('blocked-address/release')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Send mail to an address again (admin)',
    description:
      'Needs notifications.mail-block.manage (protected). Ends the block of a bounce or a complaint; ' +
      'a new bounce or complaint blocks it again. `released` is false when nothing stood against it. ' +
      'Ten an hour. Audited without the address.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: MailBlockRequest })
  @ApiOkResponse({ type: MailBlockReleasedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  @ApiTooManyRequestsResponse(LIMIT)
  @ApiServiceUnavailableResponse(NO_KEY)
  async release(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<MailBlockReleasedBody> {
    const address = this.#address(request, response, body);
    const result = await this.released.execute(context, { address });
    return this.#answer('release-mail-block-route', context, response, result);
  }

  #address(request: Request, response: Response, body: unknown): unknown {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['address']);
    if (invalid !== null) throw invalid;
    return (body as { address?: unknown }).address;
  }

  #answer<T>(
    route: string,
    context: CallContext,
    response: Response,
    result: Result<T, { readonly code: string }>,
  ): T {
    response.setHeader('Cache-Control', 'no-store');
    this.#logger.log({
      msg: `notifications.${route}`,
      outcome: result.ok ? 'done' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
