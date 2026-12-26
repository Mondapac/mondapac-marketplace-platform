import { Body, Controller, Get, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { DrawOwnReferralLink } from '../application/use-cases/draw-own-referral-link.use-case';
import { JoinByReferralCode } from '../application/use-cases/join-by-referral-code.use-case';
import { ViewOwnReferralProgress } from '../application/use-cases/view-own-referral-progress.use-case';
import { ViewOwnReferralProgram } from '../application/use-cases/view-own-referral-program.use-case';
import { ViewOwnReferrals } from '../application/use-cases/view-own-referrals.use-case';
import { DOCS, bodyOf, noStore, settle } from './http-answers';
import {
  OwnReferralMembershipBody,
  OwnReferralProgramBody,
  OwnReferralProgressBody,
  OwnReferralsBody,
  ReferralJoinRequest,
  ownReferralProgressBody,
  ownReferralsBody,
} from './seller-referral.dto';

const KEY = 'Needs marketing.own-seller-referral.manage; refused in a Login as Seller session.';

/**
 * The two shops of a referral (marketing plan PR 3.5): `referrals` for the shop that invites,
 * `referral` for the shop that was invited.
 */
@ApiTags('marketing')
@RoutePopulation('seller')
@ReadsSession()
@Controller('marketing/seller')
export class SellerReferralsController {
  readonly #logger = new Logger('SellerReferralsController');

  constructor(
    private readonly own: ViewOwnReferrals,
    private readonly draw: DrawOwnReferralLink,
    private readonly progress: ViewOwnReferralProgress,
    private readonly join: JoinByReferralCode,
    private readonly program: ViewOwnReferralProgram,
  ) {}

  @Get('referral-program')
  @ApiOperation({
    summary: 'Whether the shop has anything to see of the referral program (seller)',
    description: `${KEY} Also before the shop is approved. Off, or closed and never used, is \`shown: false\`.`,
  })
  @ApiOkResponse({ type: OwnReferralProgramBody })
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  async referralProgram(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnReferralProgramBody> {
    noStore(response);
    const result = await this.program.execute(context, undefined);
    const { shown } = settle(this.#logger, 'marketing.own-referral-program-route', context, result);
    return { shown };
  }

  @Get('referrals')
  @ApiOperation({
    summary: 'The shop’s invite code and how its referrals go (seller)',
    description: `${KEY} An approved shop only. The other shop’s name and sales are never told.`,
  })
  @ApiOkResponse({ type: OwnReferralsBody })
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async referrals(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnReferralsBody> {
    noStore(response);
    const result = await this.own.execute(context, undefined);
    return ownReferralsBody(settle(this.#logger, 'marketing.own-referrals-route', context, result));
  }

  @Post('referrals/link')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Draw a new invite code; the old one stops working (seller)',
    description: `${KEY} An approved shop only. Audited. Shops that joined stay. No body.`,
  })
  @ApiHeader(DOCS.csrf)
  @ApiOkResponse({ type: OwnReferralsBody })
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiConflictResponse({
    type: Object,
    description: 'marketing.referrals-closed, or marketing.changed (someone drew one at once)',
  })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async link(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnReferralsBody> {
    noStore(response);
    const result = await this.draw.execute(context, undefined);
    return ownReferralsBody(
      settle(this.#logger, 'marketing.own-referral-link-route', context, result),
    );
  }

  @Get('referral')
  @ApiOperation({
    summary: 'The referral that brought this shop, and how it goes (seller)',
    description: `${KEY} Also before the shop is approved.`,
  })
  @ApiOkResponse({ type: OwnReferralMembershipBody })
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async referral(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnReferralMembershipBody> {
    noStore(response);
    const result = await this.progress.execute(context, undefined);
    const own = settle(this.#logger, 'marketing.own-referral-route', context, result);
    return { referral: own && ownReferralProgressBody(own) };
  }

  @Post('referral')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Name the shop that brought this new shop (seller)',
    description:
      `${KEY} Before the shop’s first approval, once: the first shop named stays. The same code ` +
      'again answers the same referral. Audited.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiBody({ type: ReferralJoinRequest })
  @ApiOkResponse({ type: OwnReferralProgressBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse({ type: Object, description: 'marketing.referral-code-not-found' })
  @ApiConflictResponse({
    type: Object,
    description:
      'marketing.referral-not-eligible, or marketing.changed: the terms are new, show them first',
  })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async joinReferral(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<OwnReferralProgressBody> {
    noStore(response);
    const { code, termsVersion } = bodyOf(request, requestBody, ['code', 'termsVersion']);
    const result = await this.join.execute(context, { code, termsVersion });
    return ownReferralProgressBody(
      settle(this.#logger, 'marketing.referral-join-route', context, result),
    );
  }
}
