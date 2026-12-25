import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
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
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientOriginOf } from '../../../platform/rate-limit/client-origin';
import { ApplyReferralCode } from '../application/use-cases/apply-referral-code.use-case';
import { ListCustomerPromotionCredits } from '../application/use-cases/list-customer-promotion-credits.use-case';
import { ListCustomerPromotionUsages } from '../application/use-cases/list-customer-promotion-usages.use-case';
import { ListPromotionCredits } from '../application/use-cases/list-promotion-credits.use-case';
import { ViewMyReferral } from '../application/use-cases/view-my-referral.use-case';
import { ViewReceivedInvite } from '../application/use-cases/view-received-invite.use-case';
import { ViewReferralOffer } from '../application/use-cases/view-referral-offer.use-case';
import { ViewMyUpcomingCashback } from '../application/use-cases/view-my-upcoming-cashback.use-case';
import { ViewStoreFollowGift } from '../application/use-cases/view-store-follow-gift.use-case';
import { GenerateBatchCodes } from '../application/use-cases/generate-batch-codes.use-case';
import { ViewBatchCodeSummary } from '../application/use-cases/view-batch-code-summary.use-case';
import { CreateOwnPromotion } from '../application/use-cases/create-own-promotion.use-case';
import { CreatePromotion } from '../application/use-cases/create-promotion.use-case';
import { ViewPromotionReview } from '../application/use-cases/view-promotion-review.use-case';
import { DecidePromotionReview } from '../application/use-cases/decide-promotion-review.use-case';
import { EditOwnPromotion } from '../application/use-cases/edit-own-promotion.use-case';
import { EditPromotion } from '../application/use-cases/edit-promotion.use-case';
import { ListFreeShippingThresholds } from '../application/use-cases/list-free-shipping-thresholds.use-case';
import { ListOwnPromotions } from '../application/use-cases/list-own-promotions.use-case';
import { CountPromotionReviews } from '../application/use-cases/count-promotion-reviews.use-case';
import { ViewCampaignMembers } from '../application/use-cases/view-campaign-members.use-case';
import { ViewPromotionActivity } from '../application/use-cases/view-promotion-activity.use-case';
import { ListPromotionReviews } from '../application/use-cases/list-promotion-reviews.use-case';
import { ListPromotionsFull } from '../application/use-cases/list-promotions-full.use-case';
import { ListPromotions } from '../application/use-cases/list-promotions.use-case';
import { PauseOwnPromotion } from '../application/use-cases/pause-own-promotion.use-case';
import { PausePromotion } from '../application/use-cases/pause-promotion.use-case';
import { ListSellerCampaigns } from '../application/use-cases/list-seller-campaigns.use-case';
import { PreviewSellerPayout } from '../application/use-cases/preview-seller-payout.use-case';
import { PreviewQuote } from '../application/use-cases/preview-quote.use-case';
import { ResumeOwnPromotion } from '../application/use-cases/resume-own-promotion.use-case';
import { ResumePromotion } from '../application/use-cases/resume-promotion.use-case';
import { SetCoFundingOptIn } from '../application/use-cases/set-co-funding-opt-in.use-case';
import { SetFirstOrderSettings } from '../application/use-cases/set-first-order-settings.use-case';
import { SetFreeShippingThreshold } from '../application/use-cases/set-free-shipping-threshold.use-case';
import { SetFreeShippingMode } from '../application/use-cases/set-free-shipping-mode.use-case';
import { SetSellerShippingThreshold } from '../application/use-cases/set-seller-shipping-threshold.use-case';
import { ViewFreeShippingMode } from '../application/use-cases/view-free-shipping-mode.use-case';
import { SetPromotionBudget } from '../application/use-cases/set-promotion-budget.use-case';
import { SetPromotionsStatus } from '../application/use-cases/set-promotions-status.use-case';
import { ViewFirstOrderSettings } from '../application/use-cases/view-first-order-settings.use-case';
import { ViewPromotion } from '../application/use-cases/view-promotion.use-case';
import { ViewPromotionFormOptions } from '../application/use-cases/view-promotion-form-options.use-case';
import { ViewPromotionsSettings } from '../application/use-cases/view-promotions-settings.use-case';
import { closedBody, closedQuery, limitOf, refusal } from './http-answers';
import {
  AppliedReferralBody,
  appliedReferralBody,
  ApplyReferralRequest,
  CreditsBody,
  creditsBody,
  CustomerUsagesBody,
  customerUsagesBody,
  MyReferralBody,
  myReferralBody,
  ReceivedInviteBody,
  receivedInviteBody,
  ReferralOfferBody,
  referralOfferBody,
  BatchCodeSummaryBody,
  BudgetRequest,
  GenerateBatchCodesRequest,
  FirstOrderBody,
  firstOrderBody,
  FirstOrderRequest,
  OptInBody,
  OptInRequest,
  OwnPromotionBody,
  OwnPromotionsBody,
  ownBody,
  PromotionBody,
  PromotionDetailBody,
  promotionBody,
  promotionDetailBody,
  PromotionRequest,
  PromotionsBody,
  PromotionUsageListBody,
  ActivityPageBody,
  CampaignMembersBody,
  ReviewCountBody,
  activityBody,
  campaignMembersBody,
  promotionsPageBody,
  usagePageBody,
  QuoteBody,
  quoteBody,
  formOptionsBody,
  PromotionEditRequest,
  PromotionFormOptionsBody,
  QuoteRequestBody,
  ReviewDecisionRequest,
  ReviewItemBody,
  reviewItemBody,
  SellerCampaignsBody,
  sellerCampaignBody,
  SellerPayoutPreviewBody,
  sellerPayoutPreviewBody,
  ReviewQueueBody,
  SetSettingsRequest,
  SettingsBody,
  settingsBody,
  ThresholdRequest,
  ThresholdResultBody,
  FreeShippingModeBody,
  freeShippingModeBody,
  FreeShippingModeRequest,
  FreeShippingModeResultBody,
  SellerShippingThresholdResultBody,
  ThresholdsBody,
  thresholdsBody,
  UpcomingCashbackBody,
  upcomingCashbackBody,
} from './promotions.dto';
import { ReviewDetailBody, reviewDetailBody } from './admin-promotion-review-list.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const UNAUTHENTICATED = 'access.unauthenticated or session.invalid';
const PROMOTION_FIELDS = [
  'type',
  'name',
  'funding',
  'platformSplitBps',
  'combinable',
  'code',
  'startsAt',
  'endsAt',
  'hours',
  'testMode',
  'specialCampaign',
  'reward',
  'capMinor',
  'maxPerOrderMinor',
  'maxTotalUses',
  'maxUsesPerCustomer',
  'budgetMinor',
  'minSpendMinor',
  'productIds',
  'categoryIds',
  'brandIds',
  'collectionIds',
  'sellerIds',
  'zones',
  'tiers',
  'buyQty',
  'getQty',
  'giftProductId',
  'groupQty',
  'groupPriceMinor',
  'bundleItems',
  'maxRepeatsPerOrder',
  'flash',
  'segment',
  'refereeRewardMinor',
] as const;
const LIST_QUERY = [
  'q',
  'type',
  'owner',
  'funding',
  'status',
  'view',
  'sort',
  'order',
  'page',
  'limit',
] as const;
const ACTIVITY_QUERY = ['after', 'limit'] as const;

/**
 * Logs ids and codes only (a promotion's name and code are never logged), then returns the value
 * of a success or throws the HTTP form of the refusal.
 */
function settle<T>(
  logger: Logger,
  msg: string,
  context: CallContext,
  result: Result<T, { readonly code: string } & Record<string, unknown>>,
  outcome: string,
): T {
  logger.log({
    msg,
    outcome: result.ok ? outcome : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (!result.ok) throw refusal(result.error, context, logger);
  return result.value;
}

function noStore(response: Response): void {
  response.setHeader('Cache-Control', 'no-store');
}

/** The body of an unsafe route: JSON only, no key outside `allowed`. */
function bodyOf(
  request: Request,
  requestBody: unknown,
  allowed: readonly string[],
): Record<string, unknown> {
  const invalid = closedBody(request, requestBody, allowed);
  if (invalid !== null) throw invalid;
  return requestBody as Record<string, unknown>;
}

function listQueryOf(query: Record<string, unknown>) {
  const unknown = closedQuery(query, LIST_QUERY);
  if (unknown !== null) throw unknown;
  return {
    text: query.q,
    type: query.type,
    owner: query.owner,
    funding: query.funding,
    status: query.status,
    view: query.view,
    sort: query.sort,
    order: query.order,
    page: query.page,
    limit: query.limit,
  };
}

const LIST_QUERY_DOCS = [
  { name: 'q', required: false, description: 'Part of the name, or the start of the code.' },
  { name: 'type', required: false, description: 'One or more promotion types, comma-separated.' },
  { name: 'owner', required: false, enum: ['PLATFORM', 'SELLER'] },
  { name: 'funding', required: false, enum: ['SELLER', 'PLATFORM', 'CO_FUNDED'] },
  {
    name: 'status',
    required: false,
    description:
      'Only promotions that show this status: ACTIVE, SCHEDULED, PAUSED, PENDING_APPROVAL, ' +
      'REJECTED, ENDED, BUDGET_USED_UP or NEEDS_REVIEW. Not together with view.',
  },
  {
    name: 'view',
    required: false,
    description:
      'A tab: ALL, ACTIVE, SCHEDULED, PAUSED, NEEDS_REVIEW or ENDED. Not together with status.',
  },
  { name: 'sort', required: false, enum: ['CREATED', 'STARTS', 'ENDS', 'NAME', 'USES'] },
  {
    name: 'order',
    required: false,
    enum: ['asc', 'desc'],
    description: 'Default desc; asc for NAME.',
  },
  { name: 'page', required: false, description: '1 to 1000; default 1.' },
  { name: 'limit', required: false, description: '1 to 100; default 25.' },
] as const;

/**
 * Promotions for admins: the Market switch, the catalogue (full for a manager, usage counts for a
 * Viewer), the review queue, first-order and free-shipping settings and a quote preview. Thin
 * adapters over the use cases; every answer is `Cache-Control: no-store`. Whether a change needs
 * a fresh two-step code depends on the data, so it is asked of the use case, not the route.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin')
export class AdminPromotionsController {
  readonly #logger = new Logger('AdminPromotionsController');

  constructor(
    private readonly viewSettings: ViewPromotionsSettings,
    private readonly setStatus: SetPromotionsStatus,
    private readonly listUsage: ListPromotions,
    private readonly listFull: ListPromotionsFull,
    private readonly viewOne: ViewPromotion,
    private readonly create: CreatePromotion,
    private readonly edit: EditPromotion,
    private readonly pause: PausePromotion,
    private readonly resume: ResumePromotion,
    private readonly setBudget: SetPromotionBudget,
    private readonly generateCodes: GenerateBatchCodes,
    private readonly codeSummary: ViewBatchCodeSummary,
    private readonly listReviews: ListPromotionReviews,
    private readonly viewReview: ViewPromotionReview,
    private readonly decideReview: DecidePromotionReview,
    private readonly viewFirstOrder: ViewFirstOrderSettings,
    private readonly setFirstOrder: SetFirstOrderSettings,
    private readonly listThresholds: ListFreeShippingThresholds,
    private readonly setThreshold: SetFreeShippingThreshold,
    private readonly viewMode: ViewFreeShippingMode,
    private readonly setMode: SetFreeShippingMode,
    private readonly setSellerThreshold: SetSellerShippingThreshold,
    private readonly preview: PreviewQuote,
    private readonly listCredits: ListPromotionCredits,
    private readonly countReviews: CountPromotionReviews,
    private readonly campaignMembers: ViewCampaignMembers,
    private readonly activity: ViewPromotionActivity,
    private readonly customerCredits: ListCustomerPromotionCredits,
    private readonly customerUsages: ListCustomerPromotionUsages,
    private readonly formOptions: ViewPromotionFormOptions,
  ) {}

  @Get('form-options')
  @ApiOperation({
    summary: 'What the form of a new promotion needs to know about the Market (admin manager)',
    description:
      'Needs promotions.promotion.manage. The currency, the time zone and the limits the create ' +
      'and edit rules check, so that the form can say them before the admin saves.',
  })
  @ApiOkResponse({ type: PromotionFormOptionsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async getFormOptions(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    noStore(response);
    const result = await this.formOptions.execute(context, {});
    return formOptionsBody(
      settle(this.#logger, 'promotions.form-options-route', context, result, 'read'),
    );
  }

  @Get('settings')
  @ApiOperation({
    summary: 'The promotions state of the Market (admin)',
    description: 'Needs promotions.settings.view. No row means off.',
  })
  @ApiOkResponse({ type: SettingsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async getSettings(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    noStore(response);
    const result = await this.viewSettings.execute(context, {});
    return settingsBody(
      settle(this.#logger, 'promotions.view-settings-route', context, result, 'read'),
    );
  }

  @Put('settings')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Move the promotions of the Market to off or active (admin)',
    description:
      'Needs promotions.settings.manage (protected); refused in an acting-as session. Audited ' +
      'with before and after. Asking for the state the Market is in changes nothing. Turning off ' +
      'deletes nothing and a quote then carries no discount.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SetSettingsRequest })
  @ApiOkResponse({ type: SettingsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  async putSettings(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const { status } = bodyOf(request, requestBody, ['status']);
    const result = await this.setStatus.execute(context, { status });
    return settingsBody(
      settle(this.#logger, 'promotions.set-status-route', context, result, 'set'),
    );
  }

  @Get('promotions')
  @ApiOperation({
    summary: 'Promotions with their usage (admin Viewer)',
    description:
      'Needs promotions.promotion.view. Names, status and usage counts; no budget, no cap and ' +
      'no cost. Answers promotions.disabled (404) while the Market switch is off.',
  })
  @ApiQuery(LIST_QUERY_DOCS[0])
  @ApiQuery(LIST_QUERY_DOCS[1])
  @ApiQuery(LIST_QUERY_DOCS[2])
  @ApiQuery(LIST_QUERY_DOCS[3])
  @ApiQuery(LIST_QUERY_DOCS[4])
  @ApiQuery(LIST_QUERY_DOCS[5])
  @ApiQuery(LIST_QUERY_DOCS[6])
  @ApiQuery(LIST_QUERY_DOCS[7])
  @ApiQuery(LIST_QUERY_DOCS[8])
  @ApiQuery(LIST_QUERY_DOCS[9])
  @ApiOkResponse({ type: PromotionUsageListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ) {
    noStore(response);
    const result = await this.listUsage.execute(context, listQueryOf(query));
    const items = settle(this.#logger, 'promotions.list-route', context, result, 'read');
    return usagePageBody(items);
  }

  @Get('promotions/costs')
  @ApiOperation({
    summary: 'Promotions with budget, caps and spend (admin manager)',
    description: 'Needs promotions.promotion.manage. The Viewer cannot read this list.',
  })
  @ApiQuery(LIST_QUERY_DOCS[0])
  @ApiQuery(LIST_QUERY_DOCS[1])
  @ApiQuery(LIST_QUERY_DOCS[2])
  @ApiQuery(LIST_QUERY_DOCS[3])
  @ApiQuery(LIST_QUERY_DOCS[4])
  @ApiQuery(LIST_QUERY_DOCS[5])
  @ApiQuery(LIST_QUERY_DOCS[6])
  @ApiQuery(LIST_QUERY_DOCS[7])
  @ApiQuery(LIST_QUERY_DOCS[8])
  @ApiQuery(LIST_QUERY_DOCS[9])
  @ApiOkResponse({ type: PromotionsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async listCosts(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ) {
    noStore(response);
    const result = await this.listFull.execute(context, listQueryOf(query));
    const items = settle(this.#logger, 'promotions.list-full-route', context, result, 'read');
    return promotionsPageBody(items);
  }

  @Get('promotions/:id/activity')
  @ApiOperation({
    summary: 'Who changed a promotion, when, and which terms (admin manager)',
    description:
      "Newest first, from the audit rows: create, edit (with each term's before and after), " +
      'pause, resume and budget change. A step-up proof is never shown. Paged with `after` (the ' +
      '`next` of the last page) and `limit` (1 to 50, default 20).',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: ActivityPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async getActivity(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
  ) {
    noStore(response);
    const unknown = closedQuery(query, ACTIVITY_QUERY);
    if (unknown !== null) throw unknown;
    const result = await this.activity.execute(context, {
      promotionId: id,
      after: query.after,
      limit: query.limit,
    });
    return activityBody(settle(this.#logger, 'promotions.activity-route', context, result, 'read'));
  }

  @Get('promotions/:id/sellers')
  @ApiOperation({
    summary: 'The sellers of a co-funded campaign (admin manager)',
    description:
      'Oldest opt-in first; a seller that withdrew stays, with its date. Only a co-funded ' +
      'campaign has sellers (promotions.invalid-state otherwise). Seller names come from the ' +
      'seller reads of the panel.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: CampaignMembersBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.invalid-state (not co-funded)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async getCampaignSellers(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    noStore(response);
    const result = await this.campaignMembers.execute(context, { promotionId: id });
    return campaignMembersBody(
      settle(this.#logger, 'promotions.campaign-sellers-route', context, result, 'read'),
    );
  }

  @Get('promotions/:id')
  @ApiOperation({ summary: 'One promotion in full (admin manager)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: PromotionDetailBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async getOne(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    noStore(response);
    const result = await this.viewOne.execute(context, { promotionId: id });
    return promotionDetailBody(
      settle(this.#logger, 'promotions.view-route', context, result, 'read'),
    );
  }

  @Post('promotions')
  @ApiOperation({
    summary: 'Create a promotion (admin manager)',
    description:
      'Needs promotions.promotion.manage; refused in an acting-as session. A promotion that ' +
      'platform funds above the Market step-up amount, and a special campaign, need a fresh ' +
      'two-step code: second-factor.required (403, details.actionKey) otherwise. A platform ' +
      'promotion needs a budget. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PromotionRequest })
  @ApiCreatedResponse({ type: PromotionBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.code-taken' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async createPromotion(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const body = bodyOf(request, requestBody, PROMOTION_FIELDS);
    const result = await this.create.execute(context, body);
    const view = settle(this.#logger, 'promotions.create-route', context, result, 'created');
    response.status(201);
    return promotionBody(view);
  }

  @Patch('promotions/:id')
  @ApiOperation({
    summary: 'Edit a promotion (admin manager)',
    description:
      'The whole definition is sent again. Only the fields the promotion type allows to change ' +
      'after it started are accepted; promotions.not-editable (409) otherwise. The same step-up ' +
      'rule as create applies to the new terms. With `expectedUpdatedAt` (the `updatedAt` the ' +
      'form was filled from) a promotion changed since is promotions.invalid-state (409).',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: PromotionEditRequest })
  @ApiOkResponse({ type: PromotionBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'promotions.not-editable, promotions.invalid-state, promotions.code-taken or promotions.too-many-active',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async editPromotion(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const body = bodyOf(request, requestBody, [...PROMOTION_FIELDS, 'expectedUpdatedAt']);
    const result = await this.edit.execute(context, { ...body, promotionId: id });
    return promotionBody(settle(this.#logger, 'promotions.edit-route', context, result, 'edited'));
  }

  @Post('promotions/:id/pause')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pause a promotion (admin manager)',
    description: 'Its discounts stop at once. Pausing a paused promotion changes nothing.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: PromotionBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.invalid-state' })
  async pausePromotion(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    noStore(response);
    const result = await this.pause.execute(context, { promotionId: id });
    return promotionBody(settle(this.#logger, 'promotions.pause-route', context, result, 'paused'));
  }

  @Post('promotions/:id/resume')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Resume a paused promotion (admin manager)',
    description:
      'A promotion an admin paused can be resumed by an admin; a seller cannot resume one an ' +
      'admin paused.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: PromotionBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.invalid-state' })
  async resumePromotion(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    noStore(response);
    const result = await this.resume.execute(context, { promotionId: id });
    return promotionBody(
      settle(this.#logger, 'promotions.resume-route', context, result, 'resumed'),
    );
  }

  @Put('promotions/:id/budget')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set the budget of a platform promotion (admin manager)',
    description:
      'Minor units as digits. The budget never goes below what the promotion has already spent. ' +
      'A budget above the Market step-up amount needs a fresh two-step code.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: BudgetRequest })
  @ApiOkResponse({ type: PromotionBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.invalid-state' })
  async putBudget(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const { budgetMinor } = bodyOf(request, requestBody, ['budgetMinor']);
    const result = await this.setBudget.execute(context, { promotionId: id, budgetMinor });
    return promotionBody(settle(this.#logger, 'promotions.budget-route', context, result, 'set'));
  }

  @Post('promotions/:id/batch-codes')
  @ApiOperation({
    summary: 'Generate unique codes for a batch-code promotion (admin manager), as CSV',
    description:
      'Needs promotions.promotion.manage; refused in an acting-as session. The answer is a CSV ' +
      '(`text/csv`, header `code`, one code per line): the only time the plain codes exist, since ' +
      'only their hashes are stored, so save it. A code is unguessable (cryptographic random, ' +
      'the Market length and alphabet) and can be used by `maxUses` orders, of which one account ' +
      'may place `maxUsesPerAccount` (both 1 when left out). A promotion whose platform ' +
      'budget is above the Market step-up amount needs a fresh two-step code: ' +
      'second-factor.required (403, details.actionKey) otherwise. Audited with the count, never ' +
      'the codes.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: GenerateBatchCodesRequest })
  @ApiCreatedResponse({ description: 'text/csv', type: String })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.invalid-state' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async generateBatchCodes(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const { count, maxUses, maxUsesPerAccount } = bodyOf(request, requestBody, [
      'count',
      'maxUses',
      'maxUsesPerAccount',
    ]);
    const result = await this.generateCodes.execute(context, {
      promotionId: id,
      count,
      maxUses,
      maxUsesPerAccount,
    });
    const batch = settle(
      this.#logger,
      'promotions.generate-batch-codes-route',
      context,
      result,
      'created',
    );
    response.status(201);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="promotion-${batch.promotionId}-codes-${batch.batchId}.csv"`,
    );
    return ['code', ...batch.codes].join('\r\n') + '\r\n';
  }

  @Get('promotions/:id/batch-codes')
  @ApiOperation({
    summary: 'How many codes a batch-code promotion holds and how many were used',
    description: 'Needs promotions.promotion.manage. Counts only; a code is never readable again.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: BatchCodeSummaryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async batchCodeSummary(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    noStore(response);
    const result = await this.codeSummary.execute(context, { promotionId: id });
    return settle(this.#logger, 'promotions.batch-code-summary-route', context, result, 'read');
  }

  @Get('promotions/:id/credits')
  @ApiOperation({
    summary: 'The wallet credits a referral or cashback promotion has made (admin manager)',
    description:
      'Needs promotions.promotion.manage. Newest first, a page at a time (pass nextCursor as ' +
      'cursor). Works while promotions are switched off. A RECORDED credit was only noted (GST ' +
      'test mode), never paid.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 100; default 50.' })
  @ApiQuery({ name: 'cursor', required: false, description: 'nextCursor of the previous page.' })
  @ApiOkResponse({ type: CreditsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async credits(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
  ) {
    noStore(response);
    const unknown = closedQuery(query, ['limit', 'cursor']);
    if (unknown !== null) throw unknown;
    const result = await this.listCredits.execute(context, {
      promotionId: id,
      limit: limitOf(query.limit),
      cursor: query.cursor,
    });
    return creditsBody(
      settle(this.#logger, 'promotions.list-credits-route', context, result, 'read'),
    );
  }

  @Get('customers/:customerAccountId/credits')
  @ApiOperation({
    summary: 'The wallet credits one customer received from promotions (admin viewer)',
    description:
      'Needs promotions.promotion.view. Newest first, a page at a time (pass nextCursor as ' +
      'cursor). Works while promotions are switched off. A customer with none gets an empty page.',
  })
  @ApiParam({ name: 'customerAccountId', format: 'uuid' })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 100; default 50.' })
  @ApiQuery({ name: 'cursor', required: false, description: 'nextCursor of the previous page.' })
  @ApiOkResponse({ type: CreditsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async customerCreditsOf(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('customerAccountId') customerAccountId: string,
    @Query() query: Record<string, unknown>,
  ) {
    noStore(response);
    const unknown = closedQuery(query, ['limit', 'cursor']);
    if (unknown !== null) throw unknown;
    const result = await this.customerCredits.execute(context, {
      customerAccountId,
      limit: limitOf(query.limit),
      cursor: query.cursor,
    });
    return creditsBody(
      settle(this.#logger, 'promotions.list-customer-credits-route', context, result, 'read'),
    );
  }

  @Get('customers/:customerAccountId/usages')
  @ApiOperation({
    summary: 'The promotions one customer used (admin viewer)',
    description:
      'Needs promotions.promotion.view and customers.customers.view. One row per discount an ' +
      'order took (stored promotion, first-order offer or free delivery), newest first, a page ' +
      'at a time (pass nextCursor as ' +
      'cursor). RESERVED rows can still be released; only CONFIRMED rows count as used. Works ' +
      'while promotions are switched off. A customer with none gets an empty page.',
  })
  @ApiParam({ name: 'customerAccountId', format: 'uuid' })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 100; default 50.' })
  @ApiQuery({ name: 'cursor', required: false, description: 'nextCursor of the previous page.' })
  @ApiOkResponse({ type: CustomerUsagesBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async customerUsagesOf(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('customerAccountId') customerAccountId: string,
    @Query() query: Record<string, unknown>,
  ) {
    noStore(response);
    const unknown = closedQuery(query, ['limit', 'cursor']);
    if (unknown !== null) throw unknown;
    const result = await this.customerUsages.execute(context, {
      customerAccountId,
      limit: limitOf(query.limit),
      cursor: query.cursor,
    });
    return customerUsagesBody(
      settle(this.#logger, 'promotions.list-customer-usages-route', context, result, 'read'),
    );
  }

  @Get('reviews')
  @ApiOperation({
    summary: 'Seller promotions waiting for an admin (admin manager)',
    description:
      'Open reviews first: a new seller (inside the Market new-seller days), a discount above ' +
      'the Market threshold, or a post-publication check.',
  })
  @ApiOkResponse({ type: ReviewQueueBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  async getReviews(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    noStore(response);
    const result = await this.listReviews.execute(context, {});
    const items = settle(this.#logger, 'promotions.list-reviews-route', context, result, 'read');
    return { items: items.map(reviewItemBody) };
  }

  @Get('reviews/count')
  @ApiOperation({
    summary: 'How many entries of the review queue are open (admin manager)',
    description: 'For the tab and the menu badge; it reads one number, not the queue.',
  })
  @ApiOkResponse({ type: ReviewCountBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  async getReviewCount(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    noStore(response);
    const result = await this.countReviews.execute(context, {});
    return settle(this.#logger, 'promotions.count-reviews-route', context, result, 'read');
  }

  @Get('reviews/:id')
  @ApiOperation({
    summary: 'One entry of the review queue (admin manager)',
    description:
      'The promotion as it is now, the names of its products, the latest other entries of the ' +
      'seller and since when the seller sells here. `promotion.updatedAt` is the ' +
      '`promotionVersion` of the decision.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: ReviewDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  async getReview(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    noStore(response);
    const result = await this.viewReview.execute(context, { reviewId: id });
    return reviewDetailBody(
      settle(this.#logger, 'promotions.view-review-route', context, result, 'read'),
    );
  }

  @Put('reviews/:id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve or reject a queued seller promotion (admin manager)',
    description:
      'Approval activates the promotion; rejection ends it, with `rejectionReason` and an ' +
      'optional `rejectionNote` the seller reads. The body carries the `updatedAt` of ' +
      'the promotion as `promotionVersion`: a promotion changed since, or a second decision on the ' +
      'same review, answers promotions.invalid-state (409). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: ReviewDecisionRequest })
  @ApiOkResponse({ type: ReviewItemBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.invalid-state' })
  async putReview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const body = bodyOf(request, requestBody, [
      'decision',
      'promotionVersion',
      'rejectionReason',
      'rejectionNote',
    ]);
    const result = await this.decideReview.execute(context, {
      reviewId: id,
      ...body,
    });
    return reviewItemBody(
      settle(this.#logger, 'promotions.decide-review-route', context, result, 'decided'),
    );
  }

  @Get('first-order')
  @ApiOperation({
    summary: 'The first-order discount of the Market (admin manager)',
    description:
      '`source` says where the answer comes from: the stored setting, the Market file, or none.',
  })
  @ApiOkResponse({ type: FirstOrderBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  async getFirstOrder(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    noStore(response);
    const result = await this.viewFirstOrder.execute(context, {});
    return firstOrderBody(
      settle(this.#logger, 'promotions.view-first-order-route', context, result, 'read'),
    );
  }

  @Put('first-order')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set the first-order discount of the Market (admin manager)',
    description:
      'Platform-funded. A percentage needs `percentBps`, a fixed amount needs `amountMinor`. ' +
      'Audited with before and after.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: FirstOrderRequest })
  @ApiOkResponse({ type: FirstOrderBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  async putFirstOrder(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const body = bodyOf(request, requestBody, [
      'enabled',
      'kind',
      'percentBps',
      'amountMinor',
      'capMinor',
      'minSpendMinor',
      'monthlyBudgetMinor',
    ]);
    const result = await this.setFirstOrder.execute(context, body);
    return firstOrderBody(
      settle(this.#logger, 'promotions.set-first-order-route', context, result, 'set'),
    );
  }

  @Get('free-shipping')
  @ApiOperation({
    summary: 'Free-shipping thresholds of the Market (admin manager)',
    description: 'The Market default and the zones with a threshold of their own.',
  })
  @ApiOkResponse({ type: ThresholdsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  async getThresholds(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    noStore(response);
    const result = await this.listThresholds.execute(context, {});
    return thresholdsBody(
      settle(this.#logger, 'promotions.list-thresholds-route', context, result, 'read'),
    );
  }

  @Put('free-shipping/:zoneCode')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set the free-shipping threshold of one zone (admin manager)',
    description: 'Null returns the zone to the Market default. Audited with before and after.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'zoneCode' })
  @ApiBody({ type: ThresholdRequest })
  @ApiOkResponse({ type: ThresholdResultBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  async putThreshold(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('zoneCode') zoneCode: string,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const { thresholdMinor } = bodyOf(request, requestBody, ['thresholdMinor']);
    const result = await this.setThreshold.execute(context, { zoneCode, thresholdMinor });
    const value = settle(this.#logger, 'promotions.set-threshold-route', context, result, 'set');
    return {
      zoneCode: value.zoneCode,
      thresholdMinor: value.thresholdMinor === null ? null : value.thresholdMinor.toString(),
    };
  }

  @Get('free-shipping-mode')
  @ApiOperation({
    summary: 'How free delivery is earned in the Market (admin manager)',
    description:
      'Whole cart (the zone thresholds) or per seller (each seller its own threshold, or the ' +
      'per-seller default), and the sellers with a number of their own.',
  })
  @ApiOkResponse({ type: FreeShippingModeBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  async getFreeShippingMode(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    noStore(response);
    const result = await this.viewMode.execute(context, {});
    return freeShippingModeBody(
      settle(this.#logger, 'promotions.view-free-shipping-mode-route', context, result, 'read'),
    );
  }

  @Put('free-shipping-mode')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set how free delivery is earned and the per-seller default (admin manager)',
    description:
      'Platform-funded: a change of mode, or a lower per-seller default, needs a fresh two-step ' +
      'code (second-factor.required). Audited with before and after.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: FreeShippingModeRequest })
  @ApiOkResponse({ type: FreeShippingModeResultBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied, request.csrf or step-up' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  async putFreeShippingMode(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const body = bodyOf(request, requestBody, ['mode', 'sellerDefaultMinor']);
    const result = await this.setMode.execute(context, body);
    const value = settle(
      this.#logger,
      'promotions.set-free-shipping-mode-route',
      context,
      result,
      'set',
    );
    return { mode: value.mode, sellerDefaultMinor: value.sellerDefaultMinor.toString() };
  }

  @Put('free-shipping-mode/sellers/:sellerId')
  @HttpCode(200)
  @ApiOperation({
    summary: "Set a seller's own free-delivery threshold for the per-seller mode (admin manager)",
    description:
      'Null returns the seller to the per-seller default. Below the default needs a fresh ' +
      'two-step code. Audited with before and after.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiBody({ type: ThresholdRequest })
  @ApiOkResponse({ type: SellerShippingThresholdResultBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied, request.csrf or step-up' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  async putSellerShippingThreshold(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('sellerId') sellerId: string,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const { thresholdMinor } = bodyOf(request, requestBody, ['thresholdMinor']);
    const result = await this.setSellerThreshold.execute(context, { sellerId, thresholdMinor });
    const value = settle(
      this.#logger,
      'promotions.set-seller-shipping-threshold-route',
      context,
      result,
      'set',
    );
    return {
      sellerId: value.sellerId,
      thresholdMinor: value.thresholdMinor === null ? null : value.thresholdMinor.toString(),
    };
  }

  @Post('preview-quote')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Preview the discounts of a cart (admin manager)',
    description:
      'Runs the same calculation checkout will, on a cart the admin types in. The default is ' +
      'test mode, so test-mode promotions are included. Nothing is stored. With `promotion` the ' +
      'cart is priced as if that unsaved promotion were live. Refused while promotions are off.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: QuoteRequestBody })
  @ApiOkResponse({ type: QuoteBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async previewQuote(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const body = bodyOf(request, requestBody, [
      'lines',
      'shipping',
      'code',
      'isFirstOrder',
      'testMode',
      'orderCommissionMinor',
      'customer',
      'promotion',
      'promotionId',
      'insideProductIds',
    ]);
    const result = await this.preview.execute(context, body);
    return quoteBody(settle(this.#logger, 'promotions.preview-route', context, result, 'read'));
  }
}

/**
 * A seller's own promotions. The seller comes from the session, never from the request; a seller
 * who is not approved is refused by the use case's access declaration; an acting-as session is
 * refused. A seller sees and changes only its own.
 */
@ApiTags('promotions')
@RoutePopulation('seller')
@ReadsSession()
@Controller('promotions/seller')
export class SellerPromotionsController {
  readonly #logger = new Logger('SellerPromotionsController');

  constructor(
    private readonly list: ListOwnPromotions,
    private readonly create: CreateOwnPromotion,
    private readonly edit: EditOwnPromotion,
    private readonly pause: PauseOwnPromotion,
    private readonly resume: ResumeOwnPromotion,
    private readonly optIn: SetCoFundingOptIn,
    private readonly campaigns: ListSellerCampaigns,
    private readonly payoutPreview: PreviewSellerPayout,
  ) {}

  @Get('promotions')
  @ApiOperation({ summary: "The seller's own promotions" })
  @ApiQuery(LIST_QUERY_DOCS[0])
  @ApiQuery(LIST_QUERY_DOCS[1])
  @ApiQuery(LIST_QUERY_DOCS[2])
  @ApiQuery(LIST_QUERY_DOCS[3])
  @ApiQuery(LIST_QUERY_DOCS[4])
  @ApiQuery(LIST_QUERY_DOCS[5])
  @ApiQuery(LIST_QUERY_DOCS[6])
  @ApiQuery(LIST_QUERY_DOCS[7])
  @ApiQuery(LIST_QUERY_DOCS[8])
  @ApiQuery(LIST_QUERY_DOCS[9])
  @ApiOkResponse({ type: OwnPromotionsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  async listOwn(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ) {
    noStore(response);
    const { status, limit } = listQueryOf(query);
    const result = await this.list.execute(context, { status, limit: limitOf(limit) });
    const items = settle(this.#logger, 'promotions.list-own-route', context, result, 'read');
    return { items: items.map(ownBody) };
  }

  @Post('promotions')
  @ApiOperation({
    summary: 'Create a promotion on the seller own products',
    description:
      'Seller-funded. A new seller (inside the Market new-seller days) and a discount above the ' +
      'Market threshold go to an admin before they apply: the answer is status ' +
      '`PENDING_REVIEW`. Test mode, a special campaign and platform funding are not available ' +
      'to a seller.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PromotionRequest })
  @ApiCreatedResponse({ type: OwnPromotionBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'promotions.code-taken or promotions.too-many-active',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async createOwn(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const body = bodyOf(request, requestBody, PROMOTION_FIELDS);
    const result = await this.create.execute(context, body);
    const view = settle(this.#logger, 'promotions.create-own-route', context, result, 'created');
    response.status(201);
    return ownBody(view);
  }

  @Patch('promotions/:id')
  @ApiOperation({ summary: 'Edit one of the seller own promotions' })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: PromotionEditRequest })
  @ApiOkResponse({ type: OwnPromotionBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'promotions.not-editable, promotions.invalid-state, promotions.code-taken or promotions.too-many-active',
  })
  async editOwn(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const body = bodyOf(request, requestBody, [...PROMOTION_FIELDS, 'expectedUpdatedAt']);
    const result = await this.edit.execute(context, { ...body, promotionId: id });
    return ownBody(settle(this.#logger, 'promotions.edit-own-route', context, result, 'edited'));
  }

  @Post('promotions/:id/pause')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pause one of the seller own promotions' })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: OwnPromotionBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.invalid-state' })
  async pauseOwn(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    noStore(response);
    const result = await this.pause.execute(context, { promotionId: id });
    return ownBody(settle(this.#logger, 'promotions.pause-own-route', context, result, 'paused'));
  }

  @Post('promotions/:id/resume')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Resume one of the seller own promotions',
    description: 'Not available when an admin paused the promotion: access is then refused.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: OwnPromotionBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'promotions.invalid-state or promotions.too-many-active',
  })
  async resumeOwn(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    noStore(response);
    const result = await this.resume.execute(context, { promotionId: id });
    return ownBody(settle(this.#logger, 'promotions.resume-own-route', context, result, 'resumed'));
  }

  @Get('campaigns')
  @ApiOperation({
    summary: 'The open co-funded campaigns the seller may join',
    description:
      'Split into `joined` and `available`. Each campaign says what the seller and the platform ' +
      'pay (percent of the price), whether it started, and which of the seller products it ' +
      'covers. Never the platform budget or spend.',
  })
  @ApiOkResponse({ type: SellerCampaignsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async listCampaigns(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ) {
    noStore(response);
    const unknown = closedQuery(query, []);
    if (unknown !== null) throw unknown;
    const result = await this.campaigns.execute(context, {});
    const views = settle(this.#logger, 'promotions.list-campaigns-route', context, result, 'read');
    return {
      joined: views.filter((view) => view.optedIn).map(sellerCampaignBody),
      available: views.filter((view) => !view.optedIn).map(sellerCampaignBody),
    };
  }

  @Get('payout-preview')
  @ApiOperation({
    summary: 'What the shopper pays and the seller gets for one unit under a discount',
    description:
      'Pass `promotionId` (an open campaign) or `discountBps` (the seller own percentage sale), ' +
      'with `priceMinor`. With `offerId` and `variantId` of the seller own sell unit it also says ' +
      'whether the price it has now may show as a struck-through earlier price. Uses the seller ' +
      'own commission rate; without a readable rate it answers promotions.unavailable.',
  })
  @ApiQuery({ name: 'priceMinor', required: true, description: 'Digits, minor units.' })
  @ApiQuery({ name: 'promotionId', required: false })
  @ApiQuery({ name: 'discountBps', required: false })
  @ApiQuery({ name: 'offerId', required: false })
  @ApiQuery({ name: 'variantId', required: false })
  @ApiOkResponse({ type: SellerPayoutPreviewBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async previewPayout(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ) {
    noStore(response);
    const unknown = closedQuery(query, [
      'priceMinor',
      'promotionId',
      'discountBps',
      'offerId',
      'variantId',
    ]);
    if (unknown !== null) throw unknown;
    // A query value is text; the use case wants a number for the percentage and refuses the rest.
    const bps = query.discountBps;
    const result = await this.payoutPreview.execute(context, {
      ...query,
      ...(typeof bps === 'string' && /^[0-9]{1,5}$/.test(bps) ? { discountBps: Number(bps) } : {}),
    });
    return sellerPayoutPreviewBody(
      settle(this.#logger, 'promotions.preview-payout-route', context, result, 'read'),
    );
  }

  @Put('campaigns/:id/opt-in')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Opt in to, or out of, a co-funded campaign',
    description:
      'For the seller own products only. Withdrawing is possible only before the campaign ' +
      'starts (promotions.invalid-state after); it never changes what was already ordered. ' +
      'Joining needs `expectedUpdatedAt`, the `updatedAt` of the campaign the seller read: terms that ' +
      'changed since is promotions.invalid-state.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: OptInRequest })
  @ApiOkResponse({ type: OptInBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.invalid-state' })
  async putOptIn(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const body = bodyOf(request, requestBody, ['optIn', 'expectedUpdatedAt']);
    const result = await this.optIn.execute(context, { ...body, promotionId: id });
    const value = settle(this.#logger, 'promotions.opt-in-route', context, result, 'set');
    return { promotionId: value.promotionId, optedIn: value.optedIn };
  }
}

/**
 * The signed-in customer's referral code and the code of a friend. The account comes from the
 * session, never from the request. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('promotions')
@RoutePopulation('customer')
@ReadsSession()
@Controller('promotions/referral')
export class CustomerReferralController {
  readonly #logger = new Logger('CustomerReferralController');

  constructor(
    private readonly viewMine: ViewMyReferral,
    private readonly apply: ApplyReferralCode,
    private readonly received: ViewReceivedInvite,
  ) {}

  @Get('me')
  @ApiOperation({
    summary: "The customer's own referral code with the program's terms",
    description: 'Answers promotions.not-found while no referral program is live in the Market.',
  })
  @ApiOkResponse({ type: MyReferralBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async mine(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    noStore(response);
    const result = await this.viewMine.execute(context, {});
    return myReferralBody(
      settle(this.#logger, 'promotions.view-my-referral-route', context, result, 'read'),
    );
  }

  @Get('invite')
  @ApiOperation({
    summary: "The friend's invite the customer joined by, and whether they may still join by one",
    description:
      'Also after the program was switched off: an invite keeps its own terms. `waiting` and ' +
      '`ended` never say why. The invite is null when there is none.',
  })
  @ApiOkResponse({ type: ReceivedInviteBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async invite(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    noStore(response);
    const result = await this.received.execute(context, {});
    return receivedInviteBody(
      settle(this.#logger, 'promotions.view-received-invite-route', context, result, 'read'),
    );
  }

  @Post('apply')
  @HttpCode(200)
  @ApiOperation({
    summary: "Apply a friend's referral code (a new customer, before the first order)",
    description:
      'An unknown code, or a Market with no live program, is promotions.not-found. The own code, ' +
      'the code of a customer with all the rewarded friends allowed, an earlier order (or an ' +
      'unreadable order history) and an earlier referral are all ' +
      'promotions.referral-not-eligible (409). Wrong codes have a limit of their own, per account ' +
      'and per client address. The reward is paid after the first qualifying order is delivered.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ApplyReferralRequest })
  @ApiOkResponse({ type: AppliedReferralBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.referral-not-eligible' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled (Retry-After)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async applyCode(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    noStore(response);
    const { code } = bodyOf(request, requestBody, ['code']);
    const result = await this.apply.execute(context, {
      code,
      clientOrigin: clientOriginOf(clientAddressFrom(request)),
    });
    if (!result.ok && result.error.code === 'request.throttled') {
      response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
    }
    return appliedReferralBody(
      settle(this.#logger, 'promotions.apply-referral-route', context, result, 'applied'),
    );
  }
}

/**
 * What a friend's invite gives a new customer, for the page an invite link opens. Public (no session
 * read); it takes no code and holds no customer data.
 */
@ApiTags('promotions')
@RoutePopulation('customer')
@Controller('promotions/referral-offer')
export class ReferralOfferController {
  readonly #logger = new Logger('ReferralOfferController');

  constructor(private readonly offer: ViewReferralOffer) {}

  @Get()
  @ApiOperation({
    summary: "What a friend's invite gives a new customer",
    description: 'promotions.not-found while no program is live, also while one is in test mode.',
  })
  @ApiOkResponse({ type: ReferralOfferBody })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async read(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    noStore(response);
    const result = await this.offer.execute(context, {});
    return referralOfferBody(
      settle(this.#logger, 'promotions.view-referral-offer-route', context, result, 'read'),
    );
  }
}

/**
 * The signed-in customer's cashback that waits for the seller's payout release (customers phase
 * 4c, owner option A): display only, for "cashback X will be credited on date Y" on the order page
 * and the account. The account comes from the session. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('promotions')
@RoutePopulation('customer')
@ReadsSession()
@Controller('promotions/cashback')
export class CustomerCashbackController {
  readonly #logger = new Logger('CustomerCashbackController');

  constructor(private readonly upcoming: ViewMyUpcomingCashback) {}

  @Get('upcoming')
  @ApiOperation({
    summary: "The customer's own cashback not yet in the wallet",
    description:
      'PENDING cashback credits, newest first (at most 20), optionally of one order (`orderId`). ' +
      'Display only: it is not part of the wallet balance. An empty list while promotions are off.',
  })
  @ApiQuery({ name: 'orderId', required: false, schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({ type: UpcomingCashbackBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async mine(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    noStore(response);
    const orderId = query.orderId;
    const result = await this.upcoming.execute(context, {
      ...(orderId === undefined ? {} : { orderId: typeof orderId === 'string' ? orderId : '' }),
    });
    return upcomingCashbackBody(
      settle(this.#logger, 'promotions.view-my-upcoming-cashback-route', context, result, 'read'),
    );
  }
}

/**
 * A store's "Follow gift" (customers management phase 3): its live store-follower offers, for the
 * store page and the moment after Follow. Public (no session read); no customer data.
 */
@ApiTags('promotions')
@RoutePopulation('customer')
@Controller('promotions/stores')
export class StoreFollowGiftController {
  readonly #logger = new Logger('StoreFollowGiftController');

  constructor(private readonly gift: ViewStoreFollowGift) {}

  @Get(':sellerId/follow-gift')
  @ApiOperation({
    summary: "A store's live follower offers (the Follow gift)",
    description:
      'The seller’s ACTIVE store-follower promotions that have started and not ended, not in test ' +
      'mode and without a code, newest first (at most 5). An empty list while promotions are off ' +
      'in the Market. Applied at checkout only while the customer follows the store.',
  })
  @ApiOkResponse({ type: Object })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async followGift(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('sellerId') sellerId: string,
  ) {
    noStore(response);
    const result = await this.gift.execute(context, { sellerId });
    return settle(this.#logger, 'promotions.view-store-follow-gift-route', context, result, 'read');
  }
}
