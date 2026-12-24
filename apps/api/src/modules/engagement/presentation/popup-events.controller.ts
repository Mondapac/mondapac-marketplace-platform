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
import { RecordPopupEvent } from '../application/use-cases/record-popup-event.use-case';
import { POPUP_EVENT_FIELDS } from '../domain/popup-count';
import { PopupEventRequest } from './engagement.dto';
import { globalPrivacyControlOf } from './guest-cookie';
import { closedBody, logRoute, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * The storefront reports that a popup was shown, used or closed (popup upgrade PR 2.1). Aggregate
 * counts only, with no session, cookie or identifier of the shopper: the route reads no session and
 * no cookie, sets none, and neither the body nor the address is logged or kept. The answer is
 * always 204 with `no-store`, whether the event was counted or not, so it never says which popups
 * are live. Rate limited per client origin like every public route.
 */
@ApiTags('engagement')
@RoutePopulation('customer')
@RateLimit('default')
@Controller('engagement/popups')
export class PopupEventsController {
  readonly #logger = new Logger('PopupEventsController');

  constructor(private readonly recordPopup: RecordPopupEvent) {}

  @Post()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Count a popup shown, used or closed (public)',
    description:
      'No session needed; none is read and no cookie is set. One event: the popup, the version ' +
      'the buyer saw, the screen class (phone or desktop) and what happened (shown, used or ' +
      'closed). Only the numbers per popup, screen class and UTC day are kept: nothing about the ' +
      'shopper. An event for a version that is not live now is skipped silently. Nothing is ' +
      'counted when the browser sends Sec-GPC: 1. Always 204 once the body is valid.',
  })
  @ApiHeader({ name: 'Sec-GPC', required: false, description: '1: count nothing' })
  @ApiBody({ type: PopupEventRequest })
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
    const invalid = closedBody(request, body, POPUP_EVENT_FIELDS);
    if (invalid !== null) throw invalid;
    const result = await this.recordPopup.execute(context, {
      body: body as Record<string, unknown>,
      globalPrivacyControl: globalPrivacyControlOf(request.headers['sec-gpc']),
    });
    logRoute(
      this.#logger,
      'engagement.record-popup-event-route',
      context,
      result.ok ? (result.value.recorded ? 'recorded' : 'not-recorded') : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
  }
}
