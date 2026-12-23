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
import { RecordSliderEvents } from '../application/use-cases/record-slider-events.use-case';
import {
  MAX_SLIDER_EVENTS,
  MAX_SLIDERS_PER_REQUEST,
  SLIDER_REQUEST_FIELDS,
} from '../domain/slider-count';
import { SliderEventsRequest } from './engagement.dto';
import { globalPrivacyControlOf } from './guest-cookie';
import { closedBody, logRoute, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * The storefront reports which slides of its sliders were seen or clicked (slider PR 4.1).
 * Aggregate counts only, with no session, cookie or identifier of the shopper: the route reads no
 * session and no cookie, sets none, and neither the body nor the address is logged or kept. The
 * answer is always 204 with `no-store`, whether anything was counted or not, so it never says
 * which slides are live. Rate limited per client origin like every public route.
 */
@ApiTags('engagement')
@RoutePopulation('customer')
@RateLimit('default')
@Controller('engagement/sliders')
export class SliderEventsController {
  readonly #logger = new Logger('SliderEventsController');

  constructor(private readonly recordSliders: RecordSliderEvents) {}

  @Post()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Count slides seen or clicked (public)',
    description:
      'No session needed; none is read and no cookie is set. The screen class (phone or ' +
      `desktop) and 1 to ${MAX_SLIDER_EVENTS} events naming at most ${MAX_SLIDERS_PER_REQUEST} ` +
      'sliders, each a slider id, a slide id and a type (impression or click). Only the numbers ' +
      'per slide, screen class and UTC day are kept: nothing about the shopper. An event for a ' +
      'slide that is not on the site now is skipped silently. Nothing is counted when the browser ' +
      'sends Sec-GPC: 1. Always 204 once the body is valid.',
  })
  @ApiHeader({ name: 'Sec-GPC', required: false, description: '1: count nothing' })
  @ApiBody({ type: SliderEventsRequest })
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
    const invalid = closedBody(request, body, SLIDER_REQUEST_FIELDS);
    if (invalid !== null) throw invalid;
    const fields = body as Record<string, unknown>;
    const result = await this.recordSliders.execute(context, {
      device: fields.device,
      events: fields.events,
      globalPrivacyControl: globalPrivacyControlOf(request.headers['sec-gpc']),
    });
    logRoute(
      this.#logger,
      'engagement.record-slider-events-route',
      context,
      result.ok ? (result.value.recorded ? 'recorded' : 'not-recorded') : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
  }
}
