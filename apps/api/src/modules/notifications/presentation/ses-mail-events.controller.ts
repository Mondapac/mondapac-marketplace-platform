import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { MarketFromPath } from '../../../platform/http/market-from-path.decorator';
import { ReceiveMailEvent } from '../application/use-cases/receive-mail-event.use-case';
import { fail, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * The bounces and complaints of Amazon SES for one Market, which Amazon SNS brings:
 * `POST /notifications/mail-events/ses/<MARKET>`. A thin adapter: the raw body goes unchanged to one
 * use case, which checks its signature first. The Market is the path's and must be the one in the mail.
 * Nothing of the body is answered or logged.
 */
@ApiTags('notifications')
@RoutePopulation('customer')
@MarketFromPath()
@Controller('notifications/mail-events/ses')
export class SesMailEventsController {
  readonly #logger = new Logger('SesMailEventsController');

  constructor(private readonly receive: ReceiveMailEvent) {}

  @Post(':market')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Receive a bounce or complaint of Amazon SES (called by Amazon SNS only)',
    description:
      'Checks the signature (version 2), the topic and the age of the message. A hard bounce or a ' +
      'complaint blocks the address of a mail of this Market; everything else that is genuine is ' +
      'accepted and dropped. A 503 is tried again by Amazon.',
  })
  @ApiParam({ name: 'market', description: 'The Market id of this endpoint, as in HOSTED_MARKETS' })
  @ApiOkResponse({ schema: { type: 'object', properties: { received: { type: 'boolean' } } } })
  @ApiForbiddenResponse({ ...ERROR, description: 'notifications.mail-event-invalid' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'request.body-unsupported' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'notifications.mail-event-unavailable' })
  async event(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    // Amazon SNS sends its JSON as text/plain.
    if (!request.is(['text/plain', 'application/json']) || !Buffer.isBuffer(body)) {
      this.#log(context, 'request.body-unsupported');
      throw fail(415, 'request.body-unsupported');
    }
    const result = await this.receive.execute(context, { body });
    this.#log(context, result.ok ? result.value : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { received: true };
  }

  #log(context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: 'notifications.mail-event-route',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
