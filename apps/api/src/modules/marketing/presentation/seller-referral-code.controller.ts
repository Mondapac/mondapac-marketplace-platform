import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { OpenReferralCode } from '../application/use-cases/open-referral-code.use-case';
import { DOCS, bodyOf, noStore, settle } from './http-answers';
import {
  OpenedReferralCodeBody,
  ReferralCodeRequest,
  openedReferralCodeBody,
} from './seller-referral.dto';

/**
 * What an invite code offers, for the seller sign-up page (marketing plan PR 3.5). A POST, so the
 * code is in no address and no access log. No session or cookie is read, and nothing is counted.
 */
@ApiTags('marketing')
@RoutePopulation('seller')
@RateLimit('default')
@Controller('marketing/seller-referral-codes')
export class SellerReferralCodeController {
  readonly #logger = new Logger('SellerReferralCodeController');

  constructor(private readonly openCode: OpenReferralCode) {}

  @Post('open')
  @HttpCode(200)
  @ApiOperation({
    summary: 'The shop that invites and the terms of an invite code (public)',
    description:
      'No session needed. One answer for an unknown code, a replaced one, a shop that does not ' +
      'sell now and a closed program.',
  })
  @ApiBody({ type: ReferralCodeRequest })
  @ApiOkResponse({ type: OpenedReferralCodeBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiNotFoundResponse({ type: Object, description: 'marketing.referral-code-not-found' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async open(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<OpenedReferralCodeBody> {
    noStore(response);
    const { code } = bodyOf(request, requestBody, ['code']);
    const result = await this.openCode.execute(context, { code });
    return openedReferralCodeBody(
      settle(this.#logger, 'marketing.referral-code-route', context, result),
    );
  }
}
