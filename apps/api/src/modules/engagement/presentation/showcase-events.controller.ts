import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiHeader,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { RecordShowcaseEvents } from '../application/use-cases/record-showcase-events.use-case';
import { SHOWCASE_REQUEST_FIELDS } from '../domain/showcase-count';
import { ShowcaseEventsRequest } from './engagement.dto';
import { globalPrivacyControlOf } from './guest-cookie';
import { closedBody, logRoute, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * The storefront reports which showcases were shown or clicked (showcases phase 5). Aggregate
 * counts only, with no session, cookie or identifier of the shopper: the route reads no session
 * and no cookie, sets none, and neither the body nor the address is logged or kept. The answer is
 * always 204 with `no-store`, whether anything was counted or not, so it never says which
 * showcases are live. Rate limited per client origin like every public route.
 */
@ApiTags('engagement')
@RoutePopulation('customer')
@RateLimit('default')
@Controller('engagement/showcases')
export class ShowcaseEventsController {
  readonly #logger = new Logger('ShowcaseEventsController');

  constructor(private readonly recordShowcases: RecordShowcaseEvents) {}

  @Post()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Count showcases shown or clicked (public)',
    description:
      'No session needed; none is read and no cookie is set. 1 to 16 events naming at most 8 ' +
      'showcases, each a showcase id and a type (impression or click). Only the numbers per ' +
      'showcase and UTC day are kept: nothing about the shopper. An event for a showcase that is ' +
      'not live now is skipped silently. Nothing is counted when the browser sends Sec-GPC: 1. ' +
      'Always 204 once the body is valid.',
  })
  @ApiHeader({ name: 'Sec-GPC', required: false, description: '1: count nothing' })
  @ApiBody({ type: ShowcaseEventsRequest })
  @ApiNoContentResponse({ description: 'Accepted (counted or skipped)' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  async record(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<void> {
    // Set first, so an error answer is `no-store` too.
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, SHOWCASE_REQUEST_FIELDS);
    if (invalid !== null) throw invalid;
    const result = await this.recordShowcases.execute(context, {
      events: (body as Record<string, unknown>).events,
      globalPrivacyControl: globalPrivacyControlOf(request.headers['sec-gpc']),
    });
    logRoute(
      this.#logger,
      'engagement.record-showcase-events-route',
      context,
      result.ok ? (result.value.recorded ? 'recorded' : 'not-recorded') : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
  }
}
