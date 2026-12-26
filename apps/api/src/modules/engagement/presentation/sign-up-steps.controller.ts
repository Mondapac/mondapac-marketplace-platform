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
import { RecordSignUpStep } from '../application/use-cases/record-sign-up-step.use-case';
import { SIGN_UP_STEP_FIELDS } from '../domain/sign-up-count';
import { SignUpStepRequest } from './engagement.dto';
import { globalPrivacyControlOf } from './guest-cookie';
import { closedBody, logRoute, refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * The storefront reports how far a browser went with the guest sign-up popup (guest sign-up PR
 * 1.2). Aggregate counts only, with no session, cookie or identifier of the shopper: the route reads
 * no session and no cookie, sets none, and neither the body nor the address is logged or kept. The
 * answer is always 204 with `no-store`, whether the step was counted or not, so it never says which
 * popup is live. Rate limited per client origin like every public route.
 */
@ApiTags('engagement')
@RoutePopulation('customer')
@RateLimit('default')
@Controller('engagement/sign-up-steps')
export class SignUpStepsController {
  readonly #logger = new Logger('SignUpStepsController');

  constructor(private readonly recordStep: RecordSignUpStep) {}

  @Post()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Count a step of the guest sign-up popup (public)',
    description:
      'No session needed; none is read and no cookie is set. One step: the popup, the version ' +
      'the browser was given, its group of the comparison test (A is shown the popup, B is not), ' +
      'the screen class and the step. Only the numbers per UTC day, group and screen class are ' +
      'kept: nothing about the shopper. A step for a version that is not live now, or is not a ' +
      'sign-up form, is skipped silently. Nothing is counted when the browser sends Sec-GPC: 1. ' +
      'Always 204 once the body is valid.',
  })
  @ApiHeader({ name: 'Sec-GPC', required: false, description: '1: count nothing' })
  @ApiBody({ type: SignUpStepRequest })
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
    const invalid = closedBody(request, body, SIGN_UP_STEP_FIELDS);
    if (invalid !== null) throw invalid;
    const result = await this.recordStep.execute(context, {
      body: body as Record<string, unknown>,
      globalPrivacyControl: globalPrivacyControlOf(request.headers['sec-gpc']),
    });
    logRoute(
      this.#logger,
      'engagement.record-sign-up-step-route',
      context,
      result.ok ? (result.value.recorded ? 'recorded' : 'not-recorded') : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
  }
}
