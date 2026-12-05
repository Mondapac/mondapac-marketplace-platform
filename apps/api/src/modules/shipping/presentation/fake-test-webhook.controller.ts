import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { MarketFromPath } from '../../../platform/http/market-from-path.decorator';
import { ReceiveFakeTestWebhook } from '../application/use-cases/receive-fake-test-webhook.use-case';

/** The HTTP status of each refusal (the same as Uber Direct's webhook). */
export const FAKE_TEST_WEBHOOK_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'shipping.signature-invalid': 401,
  'shipping.fleet-off': 404,
  'shipping.carrier-delivery-not-found': 404,
  ...ACCESS_DENIED_STATUS,
});

const ERROR = { type: Object };

const fail = (status: number, code: string): HttpException =>
  new HttpException({ statusCode: status, code }, status);

/**
 * The test fleet's delivery status webhook of one Market:
 * `POST /shipping/carriers/fake-test/webhook/<MARKET>`, for end-to-end tests outside production
 * (packages/storefront-e2e). The same thin adapter as Uber Direct's: the raw body and the
 * `x-fake-test-signature` header (hex HMAC-SHA256 of the body under
 * `FAKE_TEST_FLEET_WEBHOOK_SECRET`) go unchanged to one use case. 404 in production, where the
 * test fleet does not exist. The answer never echoes the event.
 */
@ApiTags('shipping')
@RoutePopulation('customer')
@MarketFromPath()
@Controller('shipping/carriers/fake-test/webhook')
export class FakeTestWebhookController {
  readonly #logger = new Logger('FakeTestWebhookController');

  constructor(private readonly receive: ReceiveFakeTestWebhook) {}

  @Post(':market')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Receive a test fleet status webhook (end-to-end tests only; 404 in production)',
    description:
      'Verifies the x-fake-test-signature header (hex HMAC-SHA256 of the raw body) and takes ' +
      'each event once by its id. The body is {eventId, carrierReference, status} with a status ' +
      'word of the test fleet (QUEUED, ASSIGNED, ON_ROUTE, DONE, CANCELLED, LOST). A status change ' +
      "moves the seller order's carrier delivery forward as any fleet's report. 404 when the test " +
      'fleet is not registered (production), off for the Market, or has no signing secret.',
  })
  @ApiParam({ name: 'market', description: 'The Market id of this endpoint, as in HOSTED_MARKETS' })
  @ApiHeader({ name: 'x-fake-test-signature', required: true })
  @ApiOkResponse({ schema: { type: 'object', properties: { received: { type: 'boolean' } } } })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed, market.header-invalid or market.not-hosted',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'shipping.signature-invalid' })
  @ApiNotFoundResponse({
    ...ERROR,
    description:
      'shipping.fleet-off (production, off, or no signing secret, for the Market), or shipping.carrier-delivery-not-found',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  async webhook(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Headers('x-fake-test-signature') signature: unknown,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json' || !Buffer.isBuffer(body)) {
      this.log(context, 'request.body-unsupported');
      throw fail(415, 'request.body-unsupported');
    }
    const result = await this.receive.execute(context, { payload: body, signature });
    this.log(context, result.ok ? result.value : result.error.code);
    if (!result.ok) {
      const status = FAKE_TEST_WEBHOOK_STATUS[result.error.code];
      if (status === undefined) throw fail(500, 'internal');
      throw fail(status, result.error.code);
    }
    return { received: true };
  }

  /** The outcome and the correlation id only: never the body, the event or the signature. */
  private log(context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: 'shipping.fake-test-webhook-route',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
