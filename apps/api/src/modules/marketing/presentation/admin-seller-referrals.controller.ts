import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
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
import { DecideSellerReferral } from '../application/use-cases/decide-seller-referral.use-case';
import { PreviewReferralTerms } from '../application/use-cases/preview-referral-terms.use-case';
import { PublishReferralTerms } from '../application/use-cases/publish-referral-terms.use-case';
import { ViewReferralTerms } from '../application/use-cases/view-referral-terms.use-case';
import { ViewSellerReferral } from '../application/use-cases/view-seller-referral.use-case';
import { REFERRAL_TERM_KEYS } from '../domain/seller-referral';
import { DOCS, bodyOf, noStore, settle } from './http-answers';
import {
  ReferralDecisionRequest,
  ReferralTermsBody,
  ReferralTermsHistoryBody,
  ReferralTermsPreviewRequest,
  ReferralTermsRequest,
  SellerReferralBody,
  referralTermsBody,
  referralTermsHistoryBody,
  sellerReferralBody,
} from './seller-referral.dto';
import { ShopReferralCostBody, shopReferralCostBody } from './shop-referral-list.dto';

/**
 * The shop referral program for admins (marketing plan PR 3.5): its terms as published versions,
 * their cost check, and one referral with its decision. The list, with the names of the shops, is
 * AdminShopReferralListController.
 */
@ApiTags('marketing')
@RoutePopulation('admin')
@ReadsSession()
@Controller('marketing/admin')
export class AdminSellerReferralsController {
  readonly #logger = new Logger('AdminSellerReferralsController');

  constructor(
    private readonly terms: ViewReferralTerms,
    private readonly preview: PreviewReferralTerms,
    private readonly publish: PublishReferralTerms,
    private readonly view: ViewSellerReferral,
    private readonly decide: DecideSellerReferral,
  ) {}

  @Get('seller-referral-terms')
  @ApiOperation({
    summary: 'The terms of the shop referral program and their history (admin)',
    description:
      'Needs marketing.seller-referral.view. The newest 50 versions, also while it is off.',
  })
  @ApiOkResponse({ type: ReferralTermsHistoryBody })
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async history(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReferralTermsHistoryBody> {
    noStore(response);
    const result = await this.terms.execute(context, undefined);
    return referralTermsHistoryBody(
      settle(this.#logger, 'marketing.referral-terms-route', context, result),
    );
  }

  @Post('seller-referral-terms/preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'What terms of the shop referral program can cost at most (admin)',
    description:
      'Needs marketing.seller-referral.view. Saves nothing. The most one referral can cost, next to ' +
      "what the goal's sales leave after card fees; free delivery is not counted (`leftOut`).",
  })
  @ApiHeader(DOCS.csrf)
  @ApiBody({ type: ReferralTermsPreviewRequest })
  @ApiOkResponse({ type: ShopReferralCostBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async previewTerms(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<ShopReferralCostBody> {
    noStore(response);
    const terms = bodyOf(request, requestBody, REFERRAL_TERM_KEYS);
    const result = await this.preview.execute(context, { terms });
    return shopReferralCostBody(
      settle(this.#logger, 'marketing.referral-terms-preview-route', context, result),
    );
  }

  @Post('seller-referral-terms')
  @ApiOperation({
    summary: 'Publish new terms of the shop referral program (admin manager)',
    description:
      'Needs marketing.seller-referral.manage and a fresh two-step code. Audited. They are for ' +
      'shops that join from now on: every referral finishes on the terms of the day it joined.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiBody({ type: ReferralTermsRequest })
  @ApiCreatedResponse({ type: ReferralTermsBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse({
    type: Object,
    description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
  })
  @ApiConflictResponse({ type: Object, description: 'marketing.changed: read the terms again' })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async publishTerms(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<ReferralTermsBody> {
    noStore(response);
    const { expectedVersion, ...terms } = bodyOf(request, requestBody, [
      'expectedVersion',
      ...REFERRAL_TERM_KEYS,
    ]);
    const result = await this.publish.execute(context, { expectedVersion, terms });
    return referralTermsBody(
      settle(this.#logger, 'marketing.referral-terms-publish-route', context, result),
    );
  }

  @Get('seller-referrals/:id')
  @ApiOperation({
    summary: 'One shop referral with its own terms (admin)',
    description: 'Needs marketing.seller-referral.view.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: SellerReferralBody })
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async one(
    @Call() context: CallContext,
    @Param('id') referralId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerReferralBody> {
    noStore(response);
    const result = await this.view.execute(context, { referralId });
    return sellerReferralBody(
      settle(this.#logger, 'marketing.seller-referral-route', context, result),
    );
  }

  @Post('seller-referrals/:id/decision')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve a held shop referral, or close one (admin manager)',
    description:
      'Needs marketing.seller-referral.manage, and a fresh two-step code to approve or to take a ' +
      'given reward away. Audited. Only a held one can be approved; every other one can be ' +
      'rejected, with a reason, and what is left of its rewards ends. A rejected one never changes.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: ReferralDecisionRequest })
  @ApiOkResponse({ type: SellerReferralBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse({
    type: Object,
    description: 'marketing.changed (read it again) or marketing.invalid-state',
  })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async decision(
    @Call() context: CallContext,
    @Param('id') referralId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<SellerReferralBody> {
    noStore(response);
    const { expectedVersion, decision, reason } = bodyOf(request, requestBody, [
      'expectedVersion',
      'decision',
      'reason',
    ]);
    const result = await this.decide.execute(context, {
      referralId,
      expectedVersion,
      decision,
      reason,
    });
    return sellerReferralBody(
      settle(this.#logger, 'marketing.seller-referral-decision-route', context, result),
    );
  }
}
