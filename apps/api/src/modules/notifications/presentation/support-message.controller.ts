import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { MailSendError } from '../../../platform/mail/mail-transport';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { SendSupportMessage } from '../application/use-cases/send-support-message.use-case';
import { closedBody, fail, refusal } from './http-answers';
import { SendSupportMessageRequest, SupportMessageAccepted } from './support-contact.dto';

const ERROR = { type: Object };

/**
 * The storefront contact form (footer pages phase 2, /help/contact). No session is read: the
 * actor is the Market's anonymous actor. An unsafe request, so the actor guard checks its Origin
 * against the storefront's allow-list (population `customer`). Limited per origin in the
 * `anonymous-identity` class, with the other anonymous routes that send a mail. Nothing the
 * shopper typed is logged.
 */
@ApiTags('notifications')
@RateLimit('anonymous-identity')
@RoutePopulation('customer')
@Controller('notifications/support-messages')
export class SupportMessageController {
  readonly #logger = new Logger('SupportMessageController');

  constructor(private readonly send: SendSupportMessage) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Send a message to support (public contact form)',
    description:
      'No session needed. Name, email, topic and message, and the order number when it is about ' +
      "an order. Mailed to the Market's support address; nothing is stored.",
  })
  @ApiBody({ type: SendSupportMessageRequest })
  @ApiAcceptedResponse({ type: SupportMessageAccepted })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiForbiddenResponse({ ...ERROR, description: 'request.csrf (a refused origin)' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description:
      'notifications.support-unavailable (no support address) or notifications.mail-unavailable',
  })
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SupportMessageAccepted> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, [
      'name',
      'email',
      'orderReference',
      'topic',
      'message',
    ]);
    if (invalid !== null) throw invalid;
    try {
      const result = await this.send.execute(context, body);
      this.log(context, result.ok ? 'sent' : result.error.code);
      if (!result.ok) throw refusal(result.error, context, this.#logger);
      return result.value;
    } catch (error) {
      if (!(error instanceof MailSendError)) throw error;
      this.log(context, error.code);
      throw fail(503, 'notifications.mail-unavailable');
    }
  }

  private log(context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: 'notifications.send-support-message-route',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
