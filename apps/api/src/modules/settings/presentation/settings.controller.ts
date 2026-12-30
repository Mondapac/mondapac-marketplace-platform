import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ChangeSocialMediaSettings } from '../application/use-cases/change-social-media-settings.use-case';
import { ViewSocialMediaSettings } from '../application/use-cases/view-social-media-settings.use-case';
import { ChangeBusinessDetails } from '../application/use-cases/change-business-details.use-case';
import { ViewBusinessDetails } from '../application/use-cases/view-business-details.use-case';
import { ViewOrderAlertsSettings } from '../application/use-cases/view-order-alerts-settings.use-case';
import { ChangeOrderAlertsSettings } from '../application/use-cases/change-order-alerts-settings.use-case';
import { ViewOrderAlertsHistory } from '../application/use-cases/view-order-alerts-history.use-case';
import { ViewAdminAlertsSettings } from '../application/use-cases/view-admin-alerts-settings.use-case';
import { ChangeAdminAlertsSettings } from '../application/use-cases/change-admin-alerts-settings.use-case';
import { ViewAdminAlertsHistory } from '../application/use-cases/view-admin-alerts-history.use-case';
import { ReadAdminAlerts } from '../application/use-cases/read-admin-alerts.use-case';
import { ViewSellerSignUpSetting } from '../application/use-cases/view-seller-sign-up-setting.use-case';
import { ChangeCourierSwitches } from '../application/use-cases/change-courier-switches.use-case';
import { ViewCourierSwitches } from '../application/use-cases/view-courier-switches.use-case';
import { ChangeSellerSignUpSetting } from '../application/use-cases/change-seller-sign-up-setting.use-case';
import { ViewStorefrontListingSettings } from '../application/use-cases/view-storefront-listing-settings.use-case';
import { ChangeStorefrontListingSettings } from '../application/use-cases/change-storefront-listing-settings.use-case';
import { ViewSignInMethods } from '../application/use-cases/view-sign-in-methods.use-case';
import { ChangeSignInMethods } from '../application/use-cases/change-sign-in-methods.use-case';
import { ViewFoodDataSettings } from '../application/use-cases/view-food-data-settings.use-case';
import {
  FOOD_DATA_SAFE_SETTINGS,
  ReadFoodDataSettings,
} from '../application/use-cases/read-food-data-settings.use-case';
import { ChangeFoodDataSettings } from '../application/use-cases/change-food-data-settings.use-case';
import {
  ReadPublicStorefrontListing,
  STOREFRONT_LISTING_SAFE,
} from '../application/use-cases/read-public-storefront-listing.use-case';
import { ReadPublicFooterDetails } from '../application/use-cases/read-public-footer-details.use-case';
import { ChangeAiGatewayEmergencyStop } from '../application/use-cases/change-ai-gateway-emergency-stop.use-case';
import { ChangeAiGatewayLimits } from '../application/use-cases/change-ai-gateway-limits.use-case';
import { ChangeAiSetting } from '../application/use-cases/change-ai-setting.use-case';
import { ChangeAiModels } from '../application/use-cases/change-ai-models.use-case';
import { ChangeAiInHouse } from '../application/use-cases/change-ai-in-house.use-case';
import { ViewAiInHouse } from '../application/use-cases/view-ai-in-house.use-case';
import { ChangeAiCapabilities } from '../application/use-cases/change-ai-capabilities.use-case';
import { RevertAiGatewaySetting } from '../application/use-cases/revert-ai-gateway-setting.use-case';
import { RevertAiModelsSetting } from '../application/use-cases/revert-ai-models-setting.use-case';
import { ViewAiGatewayHistory } from '../application/use-cases/view-ai-gateway-history.use-case';
import { ViewAiModelsHistory } from '../application/use-cases/view-ai-models-history.use-case';
import { ViewAiModels } from '../application/use-cases/view-ai-models.use-case';
import { CancelAiEvaluation } from '../application/use-cases/cancel-ai-evaluation.use-case';
import { EstimateAiEvaluation } from '../application/use-cases/estimate-ai-evaluation.use-case';
import { RunAiEvaluation } from '../application/use-cases/run-ai-evaluation.use-case';
import { RunAiPlayground } from '../application/use-cases/run-ai-playground.use-case';
import { ViewAiEvaluation } from '../application/use-cases/view-ai-evaluation.use-case';
import { ViewAiEvaluations } from '../application/use-cases/view-ai-evaluations.use-case';
import { ViewAiPlaygroundSamples } from '../application/use-cases/view-ai-playground-samples.use-case';
import { ViewAiModelUsage } from '../application/use-cases/view-ai-model-usage.use-case';
import { ViewAiGatewaySettings } from '../application/use-cases/view-ai-gateway-settings.use-case';
import { ViewAiSettings } from '../application/use-cases/view-ai-settings.use-case';
import { ChangeOfferReviewSettings } from '../application/use-cases/change-offer-review-settings.use-case';
import { ViewOfferReviewSettings } from '../application/use-cases/view-offer-review-settings.use-case';
import { ChangeOfferReviewEmergencyStop } from '../application/use-cases/change-offer-review-emergency-stop.use-case';
import { ViewOfferReviewEmergencyStop } from '../application/use-cases/view-offer-review-emergency-stop.use-case';
import { ViewReviewsSettings } from '../application/use-cases/view-reviews-settings.use-case';
import { ChangeReviewsSettings } from '../application/use-cases/change-reviews-settings.use-case';
import { ChangeReviewsEmergencyStop } from '../application/use-cases/change-reviews-emergency-stop.use-case';
import { ViewReviewsHistory } from '../application/use-cases/view-reviews-history.use-case';
import { ViewReviewsBlockedWords } from '../application/use-cases/view-reviews-blocked-words.use-case';
import { AddReviewsBlockedWords } from '../application/use-cases/add-reviews-blocked-words.use-case';
import { RemoveReviewsBlockedWord } from '../application/use-cases/remove-reviews-blocked-word.use-case';
import { ChangeCartModeSetting } from '../application/use-cases/change-cart-mode-setting.use-case';
import { ChangeListPagingSetting } from '../application/use-cases/change-list-paging-setting.use-case';
import { ReadListPaging } from '../application/use-cases/read-list-paging.use-case';
import { ViewCartModeSetting } from '../application/use-cases/view-cart-mode-setting.use-case';
import { ViewListPagingSetting } from '../application/use-cases/view-list-paging-setting.use-case';
import { ChangeMonthlyRevenueTargetSetting } from '../application/use-cases/change-monthly-revenue-target-setting.use-case';
import { ViewMonthlyRevenueTargetSetting } from '../application/use-cases/view-monthly-revenue-target-setting.use-case';
import { ViewOrderAcceptanceSettings } from '../application/use-cases/view-order-acceptance-settings.use-case';
import { ChangeOrderAcceptanceSettings } from '../application/use-cases/change-order-acceptance-settings.use-case';
import { ViewAgentsSettings } from '../application/use-cases/view-agents-settings.use-case';
import { ChangeAgentsSettings } from '../application/use-cases/change-agents-settings.use-case';
import {
  SETTINGS_AGENTS_STEP_UP,
  SETTINGS_AI_EVALUATION_STEP_UP,
  SETTINGS_EMERGENCY_STOP_STEP_UP,
  SETTINGS_OFFER_REVIEW_STEP_UP,
  SETTINGS_ORDER_ACCEPTANCE_STEP_UP,
  SETTINGS_FOOD_DATA_STEP_UP,
  SETTINGS_BUSINESS_DETAILS_STEP_UP,
  SETTINGS_COURIERS_STEP_UP,
  SETTINGS_SELLER_SIGN_UP_STEP_UP,
  SETTINGS_REVIEWS_STEP_UP,
  SETTINGS_SIGN_IN_METHODS_STEP_UP,
} from '../contracts/step-up';
import { closedBody, refusal } from './http-answers';
import { CART_MODE_CODE } from '../domain/definitions';
import {
  ChangeAiSettingRequest,
  ChangeCartModeRequest,
  ChangeMonthlyRevenueTargetRequest,
  ChangeEmergencyStopRequest,
  ChangeOfferReviewRequest,
  EmergencyStopBody,
  emergencyStopBody,
  ChangeSettingRequest,
  MonthlyRevenueTargetBody,
  monthlyRevenueTargetBody,
  MonthlyRevenueTargetChangeBody,
  monthlyRevenueTargetChangeBody,
  ListPagingBody,
  listPagingBody,
  SettingBody,
  SettingChangeBody,
  settingChangeBody,
  SettingsChangeListBody,
  FoodDataSettingsBody,
  foodDataSettingsBody,
  SignInMethodsBody,
  signInMethodsBody,
  settingsChangeListBody,
  SettingsListBody,
  settingsListBody,
  AiModelsBody,
  aiModelsBody,
  AiInHouseBody,
  aiInHouseBody,
  RevertSettingRequest,
  SettingHistoryBody,
  settingHistoryBody,
  AiEvaluationCancelledBody,
  AiEvaluationEstimateBody,
  aiEvaluationEstimateBody,
  AiEvaluationQueuedBody,
  AiEvaluationRunDetailBody,
  aiEvaluationRunDetailBody,
  AiEvaluationRunListBody,
  aiEvaluationRunListBody,
  AiPlaygroundBody,
  aiPlaygroundBody,
  AiPlaygroundSamplesBody,
  aiPlaygroundSamplesBody,
  AiModelUsageBody,
  aiModelUsageBody,
  RunAiEvaluationRequest,
  RunAiPlaygroundRequest,
  AddReviewsBlockedWordsRequest,
  ReviewsBlockedWordRemovedBody,
  ReviewsBlockedWordsAddedBody,
  ReviewsBlockedWordsBody,
  reviewsBlockedWordBody,
  FooterDetailsBody,
  footerDetailsBody,
  NO_FOOTER_DETAILS,
  AdminAlertsBody,
  adminAlertsBody,
  StorefrontListingBody,
  FoodDisplayBody,
  storefrontListingBody,
} from './settings.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const STEP_UP_FORBIDDEN =
  'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
  'second-factor.enrolment-required';

const outcomeOf = (result: { ok: boolean; error?: { code: string } }): string =>
  result.ok ? 'done' : (result.error?.code ?? 'failed');

function logRoute(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  // Ids and codes only.
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/** A `limit` query as a number when it is plain digits; anything else reaches the use case as is. */
const limitOf = (limit: unknown): unknown =>
  typeof limit === 'string' && /^[0-9]{1,3}$/.test(limit) ? Number(limit) : limit;

/** A history `before` query as a number when it is plain digits; absent stays absent. */
const beforeOf = (before: unknown): unknown =>
  typeof before === 'string' && /^[0-9]{1,9}$/.test(before) ? Number(before) : before;

/** The editable Market settings, for admins. Every answer is `Cache-Control: no-store`. */

/** How a change is reviewed (Admin Inbox › System requests), for every setting write. */
const REVIEWED =
  'Where the Market reviews the marketplace area (see `review` in the view), `note` (1 to 500 ' +
  'characters) is required and the change opens a review request (`request`); a rejected or ' +
  'withdrawn request restores the value before. Elsewhere `note` is ignored.';
@ApiTags('settings')
@RoutePopulation('admin')
@ReadsSession()
@Controller('settings/admin')
export class AdminSettingsController {
  readonly #logger = new Logger('AdminSettingsController');

  constructor(
    private readonly view: ViewListPagingSetting,
    private readonly change: ChangeListPagingSetting,
    private readonly listPaging: ReadListPaging,
    private readonly viewCartMode: ViewCartModeSetting,
    private readonly changeCartMode: ChangeCartModeSetting,
    private readonly viewAi: ViewAiSettings,
    private readonly changeAi: ChangeAiSetting,
    private readonly viewOfferReview: ViewOfferReviewSettings,
    private readonly changeOfferReview: ChangeOfferReviewSettings,
    private readonly viewTarget: ViewMonthlyRevenueTargetSetting,
    private readonly changeTarget: ChangeMonthlyRevenueTargetSetting,
    private readonly viewEmergencyStop: ViewOfferReviewEmergencyStop,
    private readonly changeEmergencyStop: ChangeOfferReviewEmergencyStop,
    private readonly viewAiGateway: ViewAiGatewaySettings,
    private readonly changeAiGatewayLimits: ChangeAiGatewayLimits,
    private readonly changeAiGatewayStop: ChangeAiGatewayEmergencyStop,
    private readonly viewAiModels: ViewAiModels,
    private readonly changeAiModels: ChangeAiModels,
    private readonly viewEvaluations: ViewAiEvaluations,
    private readonly viewEvaluation: ViewAiEvaluation,
    private readonly estimateEvaluation: EstimateAiEvaluation,
    private readonly runEvaluation: RunAiEvaluation,
    private readonly cancelEvaluation: CancelAiEvaluation,
    private readonly viewPlaygroundSamples: ViewAiPlaygroundSamples,
    private readonly viewModelUsage: ViewAiModelUsage,
    private readonly runPlayground: RunAiPlayground,
    private readonly changeAiCapabilities: ChangeAiCapabilities,
    private readonly viewAiGatewayHistory: ViewAiGatewayHistory,
    private readonly viewAiModelsHistory: ViewAiModelsHistory,
    private readonly revertAiGateway: RevertAiGatewaySetting,
    private readonly revertAiModels: RevertAiModelsSetting,
    private readonly viewAiInHouse: ViewAiInHouse,
    private readonly changeAiInHouse: ChangeAiInHouse,
    private readonly viewOrderAcceptance: ViewOrderAcceptanceSettings,
    private readonly changeOrderAcceptance: ChangeOrderAcceptanceSettings,
    private readonly viewReviews: ViewReviewsSettings,
    private readonly changeReviews: ChangeReviewsSettings,
    private readonly changeReviewsStop: ChangeReviewsEmergencyStop,
    private readonly viewReviewsHistory: ViewReviewsHistory,
    private readonly viewBlockedWords: ViewReviewsBlockedWords,
    private readonly addBlockedWords: AddReviewsBlockedWords,
    private readonly removeBlockedWord: RemoveReviewsBlockedWord,
    private readonly viewSocialMedia: ViewSocialMediaSettings,
    private readonly changeSocialMedia: ChangeSocialMediaSettings,
    private readonly viewBusinessDetails: ViewBusinessDetails,
    private readonly changeBusinessDetails: ChangeBusinessDetails,
    private readonly viewAgents: ViewAgentsSettings,
    private readonly changeAgents: ChangeAgentsSettings,
    private readonly viewSellerSignUp: ViewSellerSignUpSetting,
    private readonly changeSellerSignUp: ChangeSellerSignUpSetting,
    private readonly viewCouriers: ViewCourierSwitches,
    private readonly changeCouriers: ChangeCourierSwitches,
    private readonly viewStorefrontListing: ViewStorefrontListingSettings,
    private readonly changeStorefrontListing: ChangeStorefrontListingSettings,
    private readonly viewFoodData: ViewFoodDataSettings,
    private readonly changeFoodData: ChangeFoodDataSettings,
    private readonly viewOrderAlerts: ViewOrderAlertsSettings,
    private readonly changeOrderAlerts: ChangeOrderAlertsSettings,
    private readonly viewOrderAlertsHistory: ViewOrderAlertsHistory,
    private readonly viewAdminAlerts: ViewAdminAlertsSettings,
    private readonly changeAdminAlerts: ChangeAdminAlertsSettings,
    private readonly viewAdminAlertsHistory: ViewAdminAlertsHistory,
    private readonly readAdminAlerts: ReadAdminAlerts,
    private readonly viewSignInMethods: ViewSignInMethods,
    private readonly changeSignInMethods: ChangeSignInMethods,
  ) {}

  // The reviews blocked words (reviews v2 phase 0, PR 1b): their own list, per language.
  @Get('reviews/blocked-words')
  @ApiOperation({
    summary: 'The reviews blocked words of the Market (admin)',
    description:
      'Needs settings.reviews.view. The live words, by language then word. The profanity check ' +
      'holds a review whose title or text has one of them (any language), with the Market ' +
      "config's list. Only this route shows them.",
  })
  @ApiOkResponse({ type: ReviewsBlockedWordsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async reviewsBlockedWords(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewBlockedWords.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-reviews-blocked-words-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { words: result.value.map(reviewsBlockedWordBody) };
  }

  @Post('reviews/blocked-words')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_REVIEWS_STEP_UP)
  @ApiOperation({
    summary: 'Add reviews blocked words in one language (admin)',
    description:
      'Needs the protected settings.reviews.manage and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for settings.reviews.change); refused in an ' +
      'acting-as session. `language` is an ISO 639 code; `words` 1 to 50 words or short phrases ' +
      '(2 to 64 characters, folded to lower case). A word listed already is not added again. At ' +
      'most 500 live words a language (400 too-many). Live at once; each word added is audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: AddReviewsBlockedWordsRequest })
  @ApiOkResponse({ type: ReviewsBlockedWordsAddedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  async postReviewsBlockedWords(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['language', 'words']);
    if (invalid !== null) throw invalid;
    const { language, words } = requestBody as Record<string, unknown>;
    const result = await this.addBlockedWords.execute(context, { language, words });
    logRoute(
      this.#logger,
      'settings.add-reviews-blocked-words-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return {
      added: result.value.added.map(reviewsBlockedWordBody),
      alreadyListed: result.value.alreadyListed,
    };
  }

  @Post('reviews/blocked-words/:id/remove')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_REVIEWS_STEP_UP)
  @ApiOperation({
    summary: 'Remove a reviews blocked word (admin)',
    description:
      'Needs the protected settings.reviews.manage and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for settings.reviews.change); refused in an ' +
      'acting-as session. The word stops counting at once; its row keeps who removed it and ' +
      'when. A word that is gone already is the same answer. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: ReviewsBlockedWordRemovedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  async removeReviewsBlockedWord(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.removeBlockedWord.execute(context, { id });
    logRoute(
      this.#logger,
      'settings.remove-reviews-blocked-word-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { id: result.value.id };
  }

  // Buyer reviews (reviews v2 phase 0): the Reviews page, its emergency stop and its history.
  @Get('reviews')
  @ApiOperation({
    summary: 'The buyer reviews settings of the Market (admin)',
    description:
      'Needs settings.reviews.view. reviews-status (off by default; internal, read-only, on), ' +
      'reviews-emergency-stop (off), reviews-product-reviews and reviews-seller-ratings (on), the ' +
      'review and edit windows, title and text lengths (the Market config value while no admin ' +
      'changed them), reviews-publish-mode (publish-clean, hold-text, hold-all), the seven ' +
      'reviews-check-* switches (on), the repeated-text thresholds, reviews-daily-cap, and the ' +
      'seller reply and report settings, each with its version (0 while the initial value is in ' +
      'force). Numbers are decimal text.',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async reviewsSettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewReviews.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-reviews-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('reviews')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_REVIEWS_STEP_UP)
  @ApiOperation({
    summary: 'Change the buyer reviews settings of the Market (admin)',
    description:
      'Needs the protected settings.reviews.manage and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for settings.reviews.change; without it 403 ' +
      'second-factor.required with details.actionKey); refused in an acting-as session. `changes` ' +
      'lists each changed setting once with the version the admin saw (not the emergency stop). ' +
      'All or nothing: a stale version of any of them is 409 settings.conflict and nothing is ' +
      'saved. Live at once; each change is audited and, where reviewed, opens its own review ' +
      'request (the status and the publish mode at high risk). ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putReviews(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeReviews.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-reviews-settings-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Put('reviews/emergency-stop')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_REVIEWS_STEP_UP)
  @ApiOperation({
    summary: 'Switch the buyer reviews emergency stop on or off (admin)',
    description:
      'Needs the protected settings.reviews.manage and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for settings.reviews.change); refused in an ' +
      'acting-as session. A note is always required. Live at once: while on, no review or rating ' +
      'is shown or written in the Market; nothing is deleted and moderation goes on. Audited, and ' +
      'reviewed at high risk where the area is reviewed. A stale version is 409 settings.conflict.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeEmergencyStopRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putReviewsEmergencyStop(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['value', 'expectedVersion', 'note']);
    if (invalid !== null) throw invalid;
    const { value, expectedVersion, note } = requestBody as Record<string, unknown>;
    const result = await this.changeReviewsStop.execute(context, { value, expectedVersion, note });
    logRoute(
      this.#logger,
      'settings.change-reviews-emergency-stop-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('reviews/history')
  @ApiOperation({
    summary: 'The history of one buyer reviews setting of the Market (admin)',
    description:
      'Needs settings.reviews.view. The latest changes of one reviews setting (`code`, the ' +
      'emergency stop included), newest first, at most `limit` (1 to 50, default 50): each ' +
      'version with the value before and after, when, the admin (display name, or null) and the ' +
      'note, and which one is in force. The next page: `before` set to the last version shown.',
  })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({
    name: 'before',
    required: false,
    description: 'Only versions below this one: the last version of the previous page.',
  })
  @ApiOkResponse({ type: SettingHistoryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async reviewsHistory(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query('code') code?: unknown,
    @Query('limit') limit?: unknown,
    @Query('before') before?: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewReviewsHistory.execute(context, {
      code,
      limit: limitOf(limit),
      ...(before === undefined ? {} : { before: beforeOf(before) }),
    });
    logRoute(
      this.#logger,
      'settings.view-reviews-history-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingHistoryBody(result.value);
  }

  // AI Gateway G4c: evaluation runs and the playground (design section 8, Tab 1). The fixed paths
  // (estimate) come before `:runId`, so Nest never reads them as a run id.
  @Get('ai-models/evaluations')
  @ApiOperation({
    summary: 'The AI evaluation runs of the Market (admin)',
    description:
      'Needs settings.ai-gateway.view. Newest first, 20 a page; `family` keeps one model ' +
      "family's runs and `cursor` is the `next` of the page before. Codes, numbers and ids only.",
  })
  @ApiQuery({ name: 'family', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiOkResponse({ type: AiEvaluationRunListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async aiEvaluations(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query('family') family?: unknown,
    @Query('cursor') cursor?: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewEvaluations.execute(context, { family, cursor });
    logRoute(this.#logger, 'settings.view-ai-evaluations-route', context, outcomeOf(result));
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return aiEvaluationRunListBody(result.value);
  }

  @Get('ai-models/evaluations/estimate')
  @ApiOperation({
    summary: 'The estimated cost of an AI evaluation run of a model (admin)',
    description:
      'Needs settings.ai-gateway.view. Per capability with an evaluation suite the model can ' +
      "serve in the Market, its sample count and the sum of each sample's reservation on the " +
      "model's routes; the evaluation budget left this month; and what blocks a run now. Calls " +
      'no model.',
  })
  @ApiQuery({ name: 'provider', required: true })
  @ApiQuery({ name: 'family', required: true })
  @ApiOkResponse({ type: AiEvaluationEstimateBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async aiEvaluationEstimate(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query('provider') provider?: unknown,
    @Query('family') family?: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.estimateEvaluation.execute(context, { provider, family });
    logRoute(this.#logger, 'settings.estimate-ai-evaluation-route', context, outcomeOf(result));
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return aiEvaluationEstimateBody(result.value);
  }

  @Get('ai-models/evaluations/:runId')
  @ApiOperation({
    summary: 'One AI evaluation run of the Market (admin)',
    description:
      "Needs settings.ai-gateway.view. Each capability's versions and verdict (a " +
      'pass-candidate is never a pass) and each sample: outcome, check codes, route, tokens, ' +
      'cost and latency. No model text is stored. A run of another Market is 404.',
  })
  @ApiParam({ name: 'runId', format: 'uuid' })
  @ApiOkResponse({ type: AiEvaluationRunDetailBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ai.evaluation-not-found' })
  async aiEvaluation(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('runId') runId: string,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewEvaluation.execute(context, { runId });
    logRoute(this.#logger, 'settings.view-ai-evaluation-route', context, outcomeOf(result));
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return aiEvaluationRunDetailBody(result.value);
  }

  // Always a fresh two-step code: the guard asks first, and the use case spends the proof in the
  // unit that queues the run and writes its audit row.
  @Post('ai-models/evaluations')
  @HttpCode(202)
  @RequiresStepUp(SETTINGS_AI_EVALUATION_STEP_UP)
  @ApiOperation({
    summary: 'Start an AI evaluation run of a model (admin)',
    description:
      'Needs the protected settings.ai-models.manage and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for settings.ai-evaluation.run; without it 403 ' +
      'second-factor.required with details.actionKey); refused in an acting-as session. ' +
      '`expectedEstimateMicroUsd` is the estimate the admin confirmed: a different one now is 400 ' +
      'validation.failed (expectedEstimateMicroUsd: stale), and anything that blocks the run is ' +
      '400 with family: <blocker>. Queued for the background job (one open run per model and ' +
      'Market), paid from the evaluation budget, audited. Its result is only a pass candidate.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: RunAiEvaluationRequest })
  @ApiAcceptedResponse({ type: AiEvaluationQueuedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async postAiEvaluation(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'provider',
      'family',
      'expectedEstimateMicroUsd',
    ]);
    if (invalid !== null) throw invalid;
    const { provider, family, expectedEstimateMicroUsd } = requestBody as Record<string, unknown>;
    const result = await this.runEvaluation.execute(context, {
      provider,
      family,
      expectedEstimateMicroUsd,
    });
    logRoute(this.#logger, 'settings.run-ai-evaluation-route', context, outcomeOf(result));
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { runId: result.value.runId, estimate: aiEvaluationEstimateBody(result.value.estimate) };
  }

  // Stopping spends nothing: no two-step code (design section 8).
  @Post('ai-models/evaluations/:runId/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cancel an AI evaluation run (admin)',
    description:
      'Needs the protected settings.ai-models.manage; refused in an acting-as session. A queued ' +
      'or running run of the Market stops before its next sample; any other run is 404.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'runId', format: 'uuid' })
  @ApiOkResponse({ type: AiEvaluationCancelledBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'ai.evaluation-not-found' })
  async cancelAiEvaluation(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('runId') runId: string,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.cancelEvaluation.execute(context, { runId });
    logRoute(this.#logger, 'settings.cancel-ai-evaluation-route', context, outcomeOf(result));
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { runId: result.value.runId };
  }

  @Get('ai-models/playground/samples')
  @ApiOperation({
    summary: 'The samples the AI playground can run (admin)',
    description:
      'Needs settings.ai-gateway.view. Per capability with an evaluation suite, each synthetic ' +
      "sample's id and a plain-text summary of its input. No customer data.",
  })
  @ApiOkResponse({ type: AiPlaygroundSamplesBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async aiPlaygroundSamples(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewPlaygroundSamples.execute(context, {});
    logRoute(this.#logger, 'settings.view-ai-playground-samples-route', context, outcomeOf(result));
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return aiPlaygroundSamplesBody(result.value);
  }

  // AI Gateway G5e: the scorecard's usage and the change preview's monthly estimate.
  @Get('ai-models/usage')
  @ApiOperation({
    summary: 'The AI usage of the last 30 days per model family and task type (admin)',
    description:
      'Needs settings.ai-gateway.view. Per catalogue model family: calls, failures, calls it ' +
      'took as a later attempt (stood in), cost in US micro-dollars, the p95 latency bucket and ' +
      'how many registered capabilities have a recorded evaluation pass. Per task type: calls, ' +
      "tokens and what they would cost on each family at the Market's price. Evaluation and " +
      'playground calls are left out. Numbers, codes and catalogue names only; no model text.',
  })
  @ApiOkResponse({ type: AiModelUsageBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async aiModelUsage(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewModelUsage.execute(context, {});
    logRoute(this.#logger, 'settings.view-ai-model-usage-route', context, outcomeOf(result));
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return aiModelUsageBody(result.value);
  }

  // No two-step code: ids only, a small daily limit, nothing stored or changed.
  @Post('ai-models/playground')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Run one AI evaluation sample on two models side by side (admin)',
    description:
      'Needs the protected settings.ai-models.manage; refused in an acting-as session. The body ' +
      'holds ids only (capability, sampleId, two distinct families); any other field is 400. At ' +
      'most 20 runs per admin per Market day (429 ai.playground-limit-reached). Paid from the ' +
      "evaluation budget; each answer is the capability's guarded plain text (never HTML), with " +
      'its check codes, cost, latency and route kind. Nothing is stored.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: RunAiPlaygroundRequest })
  @ApiOkResponse({ type: AiPlaygroundBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'ai.playground-limit-reached' })
  async postAiPlayground(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['capability', 'sampleId', 'families']);
    if (invalid !== null) throw invalid;
    const { capability, sampleId, families } = requestBody as Record<string, unknown>;
    const result = await this.runPlayground.execute(context, { capability, sampleId, families });
    logRoute(this.#logger, 'settings.run-ai-playground-route', context, outcomeOf(result));
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return aiPlaygroundBody(result.value);
  }

  @Get('ai-models')
  @ApiOperation({
    summary: 'The AI model choice of the Market (admin)',
    description:
      'Needs settings.ai-gateway.view. Per task type (chat, extract, write, vision) the priority ' +
      'list ai-models-<task> (none, or 1 to 3 model families comma-separated, in the order to ' +
      'try) and the saver model ai-saver-<task> (none or one family), and ai-saver-percent (50 ' +
      'to 99, default 80), each with its version; and per task type every model family of the ' +
      'route catalogue with why it cannot be chosen in the Market now.',
  })
  @ApiOkResponse({ type: AiModelsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async aiModels(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewAiModels.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-ai-models-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return aiModelsBody(result.value);
  }

  // Every change spends a two-step code in the use case's own unit, after the server checks.
  @Put('ai-models')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change the AI model choice of the Market (admin)',
    description:
      'Needs the protected settings.ai-models.manage; refused in an acting-as session. ' +
      '`changes` lists each changed setting once with the version the admin saw. Every change ' +
      'needs a fresh two-step proof of this admin (`POST identity/admin/step-up/verify` for ' +
      'settings.ai-models.change; without it 403 second-factor.required with details.actionKey). ' +
      'Server checks: each family of a changed list is in the route catalogue, once, and usable ' +
      'in the Market for every capability of its task type; a saver model passes the same checks, ' +
      'needs a list and is cheaper than its model 1 (400 validation.failed, details.fields with ' +
      'the path <code>.<index> or <code> and the problem as its code). All or nothing: a stale ' +
      'version is 409 settings.conflict. Each change is audited and, where reviewed, opens a ' +
      'high-risk review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putAiModels(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeAiModels.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-ai-models-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('ai-models/in-house')
  @ApiOperation({
    summary: 'The in-house model (Mondapac Intelligence) settings of the Market (admin)',
    description:
      'Needs settings.ai-gateway.view. Per task type (chat, extract, write, vision) the stage ' +
      'ai-in-house-stage-<task> (off, shadow, percent or default; off by default), the in-house ' +
      'model ai-in-house-model-<task> (none or one in-house family), the shadow share ' +
      'ai-in-house-shadow-<task> (0 to 100 %) and the percent share ai-in-house-rollout-<task> ' +
      '(0 to 99 %); the auto-rollback limits ai-in-house-rollback-errors and ' +
      'ai-in-house-rollback-guard (1 to 50 tenths of a percent, the server ceiling is 5 %) and ' +
      'ai-in-house-rollback-sample (100 to 10000 calls), each with its version; and per task type ' +
      'every in-house family of the route catalogue with why it cannot be its model now; and ' +
      "each task type's latest auto-rollback (rollbacks: family, stage, reason, the counts and " +
      'limits it was judged on, its time, and whether it holds the live stage off now).',
  })
  @ApiOkResponse({ type: AiInHouseBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async aiInHouse(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewAiInHouse.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-ai-in-house-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return aiInHouseBody(result.value);
  }

  // A change that sends more to the in-house model spends a two-step code in the use case's unit.
  @Put('ai-models/in-house')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change the in-house model (Mondapac Intelligence) settings of the Market (admin)',
    description:
      'Needs the protected settings.ai-models.manage; refused in an acting-as session. ' +
      '`changes` lists each changed setting once with the version the admin saw. A stage other ' +
      'than off, another model, a share raised, or a rollback limit or the minimum sample raised ' +
      'needs a fresh two-step proof of this admin (`POST identity/admin/step-up/verify` for ' +
      'settings.ai-in-house.raise; without it 403 second-factor.required with ' +
      'details.actionKey); switching off, lowering a share or tightening a limit needs none. ' +
      'Server checks on the page as it would stand (400 validation.failed, details.fields with ' +
      'the setting code as path and the problem as code): the stage is one the gateway serves ' +
      '(stage-not-served: every stage is served since G6d2), shadow needs the owner approval recorded in ADR-0052 ' +
      'for every data category of at least one capability of the task type ' +
      '(shadow-not-approved), a stage other than off needs a model (no-model) that is an ' +
      'in-house family (unknown-model, external-model) usable in the Market for every capability ' +
      'of the task type with an evaluation pass (no-capability, not-checked, region, no-key, ' +
      'retired, not-evaluated, task-unsupported), and the stage needs its own share above 0 ' +
      '(no-share). All or nothing: a stale version is 409 settings.conflict. Each change is ' +
      'audited and, where reviewed, opens a high-risk review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putAiInHouse(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeAiInHouse.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-ai-in-house-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('ai-models/history')
  @ApiOperation({
    summary: 'The history of one AI models setting of the Market (admin)',
    description:
      'Needs settings.ai-gateway.view. The latest changes of one setting of the AI models, external ' +
      'or in-house (`code`), ' +
      'newest first, at most `limit` (1 to 50, default 50): each version with the value before ' +
      'and after, when, the admin (display name, or null) and the note, and which one is in ' +
      'force. The next page: `before` set to the last version of this one.',
  })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({
    name: 'before',
    required: false,
    description: 'Only versions below this one: the last version of the previous page.',
  })
  @ApiOkResponse({ type: SettingHistoryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async aiModelsHistory(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query('code') code?: unknown,
    @Query('limit') limit?: unknown,
    @Query('before') before?: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewAiModelsHistory.execute(context, {
      code,
      limit: limitOf(limit),
      ...(before === undefined ? {} : { before: beforeOf(before) }),
    });
    logRoute(
      this.#logger,
      'settings.view-ai-models-history-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingHistoryBody(result.value);
  }

  // Every revert spends a two-step code in the use case's own unit, after the server checks.
  @Post('ai-models/revert')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Revert one AI models setting of the Market to an earlier version (admin)',
    description:
      'Needs the protected settings.ai-models.manage; refused in an acting-as session. Brings `code` back to ' +
      'the value of `version` (0: the default) from the version in force the admin saw ' +
      '(`expectedVersion`; a stale one is 409 settings.conflict). A forward change: a new ' +
      'version with its history and audit row and, where reviewed, a high-risk review request. ' +
      "The External models tab's server checks run again on the page as it would stand (400 " +
      'validation.failed, as for PUT ai-models); for an in-house setting (Mondapac Intelligence, ' +
      'including rolling the in-house model back to a previous version) those of PUT ' +
      'ai-models/in-house. ' +
      'Every revert needs a fresh two-step proof of this admin (`POST ' +
      'identity/admin/step-up/verify` for settings.ai-settings.revert; without it 403 ' +
      'second-factor.required with details.actionKey). A version not in the history is 400 ' +
      'validation.failed on `version`, and the value already in force is validation.failed on ' +
      '`version` with code `same` (no proof spent). In an incident use the direct change ' +
      'instead (switch a capability off, lower a cap, switch the emergency stop on), which needs ' +
      'no two-step code, since every revert asks for one. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: RevertSettingRequest })
  @ApiOkResponse({ type: SettingChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async revertAiModelsSetting(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'code',
      'version',
      'expectedVersion',
      'note',
    ]);
    if (invalid !== null) throw invalid;
    const { code, version, expectedVersion, note } = requestBody as Record<string, unknown>;
    const result = await this.revertAiModels.execute(context, {
      code,
      version,
      expectedVersion,
      note,
    });
    logRoute(
      this.#logger,
      'settings.revert-ai-models-setting-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingChangeBody(result.value);
  }

  @Get('ai-gateway')
  @ApiOperation({
    summary: 'The AI Gateway settings of the Market (admin)',
    description:
      'Needs settings.ai-gateway.view. ai-gateway-emergency-stop (off by default) and the caps ' +
      'ai-cap-market-day, ai-cap-market-month, ai-cap-capability-day, ai-cap-seller-day and ' +
      'ai-cap-guest-day (none by default, else whole US micro-dollars as decimal text; 0 allows ' +
      'nothing), ai-cap-evaluation-month (default 0, never none), and the buyer assistant ' +
      "chat's own ai-cap-buyer-chat-day and ai-cap-buyer-chat-month (defaults 10000000 and " +
      '200000000, or none), and the capability switches ai-capability-<capability> (on by ' +
      'default, or off), each with its version (0 while the default is in force).',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async aiGatewaySettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewAiGateway.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-ai-gateway-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  // No @RequiresStepUp on the two AI Gateway writes: only a change that allows more AI spends a
  // two-step code (design section 8), which the use case decides and spends in its own unit.
  @Put('ai-gateway/limits')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change the AI caps of the Market (admin)',
    description:
      'Needs the protected settings.ai-gateway.manage; refused in an acting-as session. ' +
      '`changes` lists each changed cap once with the version the admin saw; a value is `none` ' +
      'or whole US micro-dollars (0 to 1000000000000); ai-cap-buyer-chat-day may not be above ' +
      'ai-cap-buyer-chat-month when both are numbers (validation.failed, path ' +
      'ai-cap-buyer-chat-day). Raising or lifting any cap needs a fresh ' +
      'two-step proof of this admin (`POST identity/admin/step-up/verify` for ' +
      'settings.ai-gateway-limits.raise; without it 403 second-factor.required with ' +
      'details.actionKey); lowering needs none. All or nothing: a stale version is 409 ' +
      'settings.conflict. Each change is audited and, where reviewed, opens a high-risk review ' +
      'request; a rejected review never raises a cap. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putAiGatewayLimits(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeAiGatewayLimits.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-ai-gateway-limits-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Put('ai-gateway/emergency-stop')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Switch the AI emergency stop of the Market on or off (admin)',
    description:
      'Needs the protected settings.ai-gateway.manage; refused in an acting-as session. A note ' +
      'is always required. On: every AI capability of the Market is off from the next call, with ' +
      'no two-step code. Off (AI on again): needs a fresh two-step proof of this admin (`POST ' +
      'identity/admin/step-up/verify` for settings.ai-gateway-emergency-stop.resume; without it ' +
      '403 second-factor.required with details.actionKey). Audited and reviewed at high risk ' +
      'where the area is reviewed; a rejected review never switches it off. A stale version is ' +
      '409 settings.conflict.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeEmergencyStopRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putAiGatewayEmergencyStop(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['value', 'expectedVersion', 'note']);
    if (invalid !== null) throw invalid;
    const { value, expectedVersion, note } = requestBody as Record<string, unknown>;
    const result = await this.changeAiGatewayStop.execute(context, {
      value,
      expectedVersion,
      note,
    });
    logRoute(
      this.#logger,
      'settings.change-ai-gateway-emergency-stop-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Put('ai-gateway/capabilities')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Switch single AI capabilities of the Market off or on (admin)',
    description:
      'Needs the protected settings.ai-gateway.manage; refused in an acting-as session. ' +
      '`changes` lists each changed switch once (ai-capability-assistant-buyer-chat, ' +
      'ai-capability-catalog-description-writer-seller, ' +
      'ai-capability-catalog-description-writer-admin, ai-capability-assistant-seller-chat, ' +
      'ai-capability-assistant-seller-extract, ai-capability-assistant-seller-read-file, ai-capability-catalog-label-read, ai-capability-assistant-buyer-read-list; `off` or `on`, `on` by default) with the ' +
      'version the admin saw; the switches are read with GET ai-gateway. Off: the capability is ' +
      'off from the next call, with no two-step code. On: needs a fresh two-step proof of this ' +
      'admin (`POST identity/admin/step-up/verify` for settings.ai-capability.resume; without it ' +
      '403 second-factor.required with details.actionKey). The module switches and the seller ' +
      'switch still apply. All or nothing: a stale version is 409 settings.conflict. Each change ' +
      'is audited and, where reviewed, opens a high-risk review request; a rejected review never ' +
      'switches a capability on. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putAiCapabilities(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeAiCapabilities.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-ai-capabilities-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('ai-gateway/history')
  @ApiOperation({
    summary: 'The history of one AI Gateway setting of the Market (admin)',
    description:
      'Needs settings.ai-gateway.view. The latest changes of one setting of the AI Gateway (`code`), ' +
      'newest first, at most `limit` (1 to 50, default 50): each version with the value before ' +
      'and after, when, the admin (display name, or null) and the note, and which one is in ' +
      'force. The next page: `before` set to the last version of this one.',
  })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({
    name: 'before',
    required: false,
    description: 'Only versions below this one: the last version of the previous page.',
  })
  @ApiOkResponse({ type: SettingHistoryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async aiGatewayHistory(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query('code') code?: unknown,
    @Query('limit') limit?: unknown,
    @Query('before') before?: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewAiGatewayHistory.execute(context, {
      code,
      limit: limitOf(limit),
      ...(before === undefined ? {} : { before: beforeOf(before) }),
    });
    logRoute(
      this.#logger,
      'settings.view-ai-gateway-history-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingHistoryBody(result.value);
  }

  // Every revert spends a two-step code in the use case's own unit, after the server checks.
  @Post('ai-gateway/revert')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Revert one AI Gateway setting of the Market to an earlier version (admin)',
    description:
      'Needs the protected settings.ai-gateway.manage; refused in an acting-as session. Brings `code` back to ' +
      'the value of `version` (0: the default) from the version in force the admin saw ' +
      '(`expectedVersion`; a stale one is 409 settings.conflict). A forward change: a new ' +
      'version with its history and audit row and, where reviewed, a high-risk review request. ' +
      'ai-cap-buyer-chat-day is still never above ai-cap-buyer-chat-month; a revert of ' +
      'ai-gateway-emergency-stop always needs a note. ' +
      'Every revert needs a fresh two-step proof of this admin (`POST ' +
      'identity/admin/step-up/verify` for settings.ai-settings.revert; without it 403 ' +
      'second-factor.required with details.actionKey). A version not in the history is 400 ' +
      'validation.failed on `version`, and the value already in force is validation.failed on ' +
      '`version` with code `same` (no proof spent). In an incident use the direct change ' +
      'instead (switch a capability off, lower a cap, switch the emergency stop on), which needs ' +
      'no two-step code, since every revert asks for one. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: RevertSettingRequest })
  @ApiOkResponse({ type: SettingChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async revertAiGatewaySetting(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'code',
      'version',
      'expectedVersion',
      'note',
    ]);
    if (invalid !== null) throw invalid;
    const { code, version, expectedVersion, note } = requestBody as Record<string, unknown>;
    const result = await this.revertAiGateway.execute(context, {
      code,
      version,
      expectedVersion,
      note,
    });
    logRoute(
      this.#logger,
      'settings.revert-ai-gateway-setting-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingChangeBody(result.value);
  }

  @Get('offer-review/emergency-stop')
  @ApiOperation({
    summary: 'Whether the Offer review emergency stop is on (admin)',
    description:
      'Any admin of the Market (the banner on every admin page): on, the version, when it was ' +
      'last switched and the display name of who switched it.',
  })
  @ApiOkResponse({ type: EmergencyStopBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async emergencyStop(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewEmergencyStop.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-offer-review-emergency-stop-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return emergencyStopBody(result.value);
  }

  @Put('offer-review/emergency-stop')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_EMERGENCY_STOP_STEP_UP)
  @ApiOperation({
    summary: 'Switch the Offer review emergency stop on or off (admin)',
    description:
      'Needs the protected settings.offer-review.emergency-stop and a fresh two-step proof of ' +
      'this admin (`POST identity/admin/step-up/verify` for ' +
      'settings.offer-review-emergency-stop.change; without it 403 second-factor.required with ' +
      'details.actionKey); refused in an acting-as session. A rejected review never switches it ' +
      'off. A note is always required. Live at once: while on, every new ' +
      'Offer of the Market waits for an admin; live Offers stay live. Audited, and reviewed at ' +
      'high risk where the area is reviewed. A stale version is 409 settings.conflict.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeEmergencyStopRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putEmergencyStop(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['value', 'expectedVersion', 'note']);
    if (invalid !== null) throw invalid;
    const { value, expectedVersion, note } = requestBody as Record<string, unknown>;
    const result = await this.changeEmergencyStop.execute(context, {
      value,
      expectedVersion,
      note,
    });
    logRoute(
      this.#logger,
      'settings.change-offer-review-emergency-stop-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('monthly-revenue-target')
  @ApiOperation({
    summary: 'The monthly revenue target of the Market (admin)',
    description:
      'Needs settings.monthly-revenue-target.view. The GMV with tax the Market aims for in each ' +
      "calendar month of its zone, in the Market's currency (minor units as a string); null while " +
      'none is set (version 0). It stays in force for every month until changed.',
  })
  @ApiOkResponse({ type: MonthlyRevenueTargetBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async monthlyRevenueTarget(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewTarget.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-monthly-revenue-target-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const [view] = result.value;
    if (view === undefined) throw refusal({ code: 'internal' }, context, this.#logger);
    return monthlyRevenueTargetBody(view);
  }

  @Put('monthly-revenue-target')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set or clear the monthly revenue target of the Market (admin)',
    description:
      'Needs settings.monthly-revenue-target.manage; refused in an acting-as session. `target` ' +
      "is minor units above zero (at most 15 digits) in the Market's own currency, or null to " +
      'clear it. The body carries the version the admin saw: a stale edit is 409 ' +
      'settings.conflict. Audited with the target before and after; asking for the target ' +
      'already in force changes nothing. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeMonthlyRevenueTargetRequest })
  @ApiOkResponse({ type: MonthlyRevenueTargetChangeBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed (details.fields: target, target.amount, target.currency, ...)',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putMonthlyRevenueTarget(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['target', 'expectedVersion', 'note']);
    if (invalid !== null) throw invalid;
    const { target, expectedVersion, note } = requestBody as {
      target?: unknown;
      expectedVersion?: unknown;
      note?: unknown;
    };
    const result = await this.changeTarget.execute(context, { target, expectedVersion, note });
    logRoute(
      this.#logger,
      'settings.change-monthly-revenue-target-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return monthlyRevenueTargetChangeBody(result.value);
  }

  @Get('offer-review')
  @ApiOperation({
    summary: 'The Offer review policy of the Market (admin)',
    description:
      'Needs settings.offer-review.view. offer-review-mode (risk-based by default), ' +
      'offer-review-probation-offers (10), offer-review-reference-sellers (3), ' +
      'offer-review-price-band (50, percent), offer-review-sampling (5, percent) and ' +
      'offer-review-certificate-badges (review), offer-review-backlog-count (50) and ' +
      'offer-review-backlog-hours (24, business hours), each with its version (0 while the default is ' +
      'in force). Numbers are decimal text.',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async offerReviewSettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewOfferReview.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-offer-review-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('offer-review')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_OFFER_REVIEW_STEP_UP)
  @ApiOperation({
    summary: 'Change the Offer review policy of the Market (admin)',
    description:
      'Needs settings.offer-review.manage and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for settings.offer-review.change; without it 403 ' +
      'second-factor.required with details.actionKey); refused in an acting-as session. `changes` lists each ' +
      'changed setting once with the version the admin saw. All or nothing: a stale version of ' +
      'any of them is 409 settings.conflict and nothing is saved. Each change is audited and, ' +
      'where reviewed, opens its own review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putOfferReview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeOfferReview.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-offer-review-settings-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('order-acceptance')
  @ApiOperation({
    summary: 'The Order acceptance settings of the Market (admin)',
    description:
      'Needs settings.order-acceptance.view (seller accept flow, phase 2). order-acceptance-mode ' +
      '(manual by default, or automatic), order-acceptance-fast-minutes (30, Instant and Same day), ' +
      'order-acceptance-business-minutes (120, Scheduled and Pickup), ' +
      'order-acceptance-business-days (1,2,3,4,5,6: ISO weekdays, Monday 1), ' +
      'order-acceptance-opens (09:00) and order-acceptance-closes (18:00) in the seller own zone, ' +
      'order-ready-grace-hours (24) and order-acceptance-reminder-minutes (10, 0 = off), each with its version (0 while the default is in force). ' +
      "The stores' own hours (ADR-0064): order-acceptance-store-hours (off) and the limits " +
      'store-hours-pause-max-hours, store-hours-busy-steps (15,30,45: ascending minutes), ' +
      'store-hours-closed-days-max, store-hours-pickup-days-ahead, store-hours-periods-per-day and ' +
      'store-hours-special-days; a limit never saved shows the initial value of the Market config. ' +
      'Numbers are decimal text.',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async orderAcceptanceSettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewOrderAcceptance.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-order-acceptance-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('order-acceptance')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_ORDER_ACCEPTANCE_STEP_UP)
  @ApiOperation({
    summary: 'Change the Order acceptance settings of the Market (admin)',
    description:
      'Needs settings.order-acceptance.manage (protected) and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for settings.order-acceptance.change; without it 403 ' +
      'second-factor.required with details.actionKey); refused in an acting-as session. `changes` ' +
      'lists each changed setting once with the version the admin saw. All or nothing: a stale ' +
      'version of any of them is 409 settings.conflict and nothing is saved. The business hours ' +
      'must open before they close (validation.failed, code opens-before-closes), and the open ' +
      'periods of a day times the special days must not pass 256 (too-many-special-periods). Each change is ' +
      'audited and, where reviewed, opens its own review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putOrderAcceptance(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeOrderAcceptance.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-order-acceptance-settings-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('agents')
  @ApiOperation({
    summary: 'The Agents settings of the Market (admin)',
    description:
      'Needs settings.agents.view (protected; ADR-0045 decision 9). agents-enabled (off by ' +
      'default), agents-payout-automatic (off), agents-payout-manual (off), agents-default-rate-bps ' +
      '(1000), agents-max-rate-bps (3000), agents-code-ttl-hours (72), agents-code-max-ttl-hours ' +
      '(168), agents-referral-backdate-days (30), agents-statement-close-day (1), ' +
      'agents-statement-min-amount (2000 minor units of the statement currency), ' +
      'agents-negative-balance-alert-months (3), agents-payout-day (10) and ' +
      'agents-conversation-writes-per-hour (30), each with its version (0 while the default is in ' +
      'force). Numbers are decimal text.',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async agentsSettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewAgents.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-agents-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('agents')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_AGENTS_STEP_UP)
  @ApiOperation({
    summary: 'Change the Agents settings of the Market (admin)',
    description:
      'Needs settings.agents.manage (protected) and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for settings.agents.change; without it 403 ' +
      'second-factor.required with details.actionKey); refused in an acting-as session. `changes` ' +
      'lists each changed setting once with the version the admin saw. All or nothing: a stale ' +
      'version of any of them is 409 settings.conflict and nothing is saved. The default rate may ' +
      'not be above the maximum rate, nor the join code lifetime above the longest ' +
      '(validation.failed, code default-within-maximum). Each change is audited and, where ' +
      'reviewed, opens its own review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putAgents(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeAgents.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-agents-settings-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('social-media')
  @ApiOperation({
    summary: 'The footer social media settings of the Market (admin)',
    description:
      'Needs settings.social-media.view (footer pages, phase 4). For each network (instagram, ' +
      'facebook, tiktok, youtube, x, linkedin, pinterest, whatsapp, telegram) ' +
      'social-<network>-enabled (off or on, off by default) and social-<network>-url (none, or an ' +
      'https link on the network own host), each with its version (0 while the default is in ' +
      'force). The company ABN is on GET settings/admin/business-details.',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async socialMediaSettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewSocialMedia.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-social-media-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('social-media')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change the footer social media settings of the Market (admin)',
    description:
      'Needs settings.social-media.manage (protected); refused in an acting-as session. `changes` ' +
      'lists each changed setting once with the version the admin saw. All or nothing: a stale ' +
      'version of any of them is 409 settings.conflict and nothing is saved. A link outside its ' +
      'network host or a link that is not https is validation.failed. Each change is audited (set or not set) and, where reviewed, opens its ' +
      'own review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putSocialMedia(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeSocialMedia.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-social-media-settings-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('business-details')
  @ApiOperation({
    summary: 'The business details of the Market (admin)',
    description:
      'Needs settings.business-details.view (Settings › General › Business details; footer ' +
      'management phase 4). business-legal-name, business-trading-name, company-abn (eleven ' +
      'digits), business-address-street, business-address-city, business-address-state, ' +
      'business-address-postcode and business-address-country (ISO 3166-1 alpha-2), each none ' +
      'until set, with its version (0 while the default is in force). The footer company line, ' +
      'the search engines organisation data and the mail footer read them.',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async businessDetailsSettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewBusinessDetails.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-business-details-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('business-details')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_BUSINESS_DETAILS_STEP_UP)
  @ApiOperation({
    summary: 'Change the business details of the Market (admin)',
    description:
      'Needs settings.business-details.manage (protected); refused in an acting-as session. Every ' +
      'change needs a fresh two-step proof of this admin (`POST identity/admin/step-up/verify` ' +
      'for settings.business-details.change; without it 403 second-factor.required with ' +
      'details.actionKey). `changes` lists each changed field once with the version the admin saw. All or nothing: a ' +
      'stale version of any of them is 409 settings.conflict and nothing is saved. Text that is ' +
      'too long, not trimmed or holds a control, format or markup character, an ABN with wrong ' +
      'check digits, a postcode outside 3 to 12 letters or digits or a country that is not a ' +
      'known ISO code is validation.failed; none clears a field. Each change is audited (set or not ' +
      'set) and, where reviewed, opens its own review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putBusinessDetails(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeBusinessDetails.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-business-details-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('seller-sign-up')
  @ApiOperation({
    summary: 'The Seller sign-up settings of the Market (admin)',
    description:
      'Needs settings.seller-sign-up.view. seller-sign-up (on or off; off by default): whether ' +
      'people can create a seller account themselves. seller-application-answer-days (1 to 10): ' +
      'within how many business days an application is answered. seller-register-lookup (on or ' +
      'off): whether the business register is asked; left out in a Market without one, and ' +
      'without effect while its key is missing. seller-application-reminders (on or off; off by ' +
      'default): whether unfinished applications are reminded by email. Each with its version (0 while ' +
      'the Market starts from its configuration).',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async sellerSignUpSetting(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewSellerSignUp.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-seller-sign-up-setting-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('seller-sign-up')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_SELLER_SIGN_UP_STEP_UP)
  @ApiOperation({
    summary: 'Change the Seller sign-up settings of the Market (admin)',
    description:
      'Needs settings.seller-sign-up.manage (protected); refused in an acting-as session. Every ' +
      'change needs a fresh two-step proof of this admin (`POST identity/admin/step-up/verify` ' +
      'for settings.seller-sign-up.change; without it 403 second-factor.required with ' +
      'details.actionKey). `changes` holds each setting with the version the admin saw; a ' +
      'stale version is 409 settings.conflict. In force from the next sign-up and the next ' +
      'submitted application; sellers who have an account and applications that wait are not ' +
      'affected. Audited and, where reviewed, opens a review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putSellerSignUp(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeSellerSignUp.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-seller-sign-up-setting-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('couriers')
  @ApiOperation({
    summary: 'Which couriers take new orders in the Market (admin)',
    description:
      'Needs settings.connections.view. One setting (on or off; off by default) for each courier the ' +
      'Market has settings of: courier-mondapac-drive, courier-uber-direct, courier-zoom2u, ' +
      'courier-doordash-drive and courier-auspost, with its version (0 while the Market starts from ' +
      'its configuration). A courier that is on without its keys still gets no order.',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async courierSwitches(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewCouriers.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-courier-switches-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('couriers')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_COURIERS_STEP_UP)
  @ApiOperation({
    summary: 'Switch couriers on or off for new orders (admin)',
    description:
      'Needs settings.connections.manage (protected); refused in an acting-as session. Every change ' +
      'needs a fresh two-step proof of this admin (`POST identity/admin/step-up/verify` for ' +
      'settings.couriers.change; without it 403 second-factor.required with details.actionKey). ' +
      '`changes` holds each setting with the version the admin saw; a stale version is 409 ' +
      'settings.conflict. Off, the courier gets no quote request and no booking; deliveries it ' +
      'already has are still followed and can be cancelled. Other servers follow within 15 seconds. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putCourierSwitches(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeCouriers.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-courier-switches-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('storefront-listing')
  @ApiOperation({
    summary: 'The Storefront settings Product listings tab of the Market (admin)',
    description:
      'Needs settings.storefront-listing.view (lazy load phase 1). storefront-listing-style ' +
      '(numbered, load-more or auto; auto by default), storefront-listing-page-size (12 to 60 in ' +
      'steps of 12; 24), storefront-listing-auto-loads (0 to 10; 3) and ' +
      'storefront-listing-max-products (96 to 480 in steps of 12; 240), each with its version ' +
      '(0 while the default is in force).',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async storefrontListingSettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewStorefrontListing.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-storefront-listing-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('storefront-listing')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change the Product listings tab of the Market (admin)',
    description:
      'Needs settings.storefront-listing.manage (protected); refused in an acting-as session. ' +
      '`changes` lists each changed setting once with the version the admin saw. All or nothing: ' +
      'a stale version of any of them is 409 settings.conflict and nothing is saved. A value ' +
      'outside its bounds or not a multiple of 12 is validation.failed. Each change is audited ' +
      'and, where reviewed, opens its own review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putStorefrontListing(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeStorefrontListing.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-storefront-listing-settings-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('order-alerts')
  @ApiOperation({
    summary: 'The Order alerts page of the Market (admin)',
    description:
      'Needs settings.order-alerts.view (panel sound phase 1). order-alerts-tone (rising, bell or phone), order-alerts-volume (normal, loud or maximum), ' +
      'order-alerts-repeat, order-alerts-outside-hours, order-alerts-seller-off and ' +
      'order-alerts-counter-screen and order-alerts-phone-notifications (on or off), ' +
      'order-alerts-first-seconds and order-alerts-later-seconds (5 to 30) and ' +
      'order-alerts-silence-minutes (1 to 15). Each with its version (0 while ' +
      'the default is in force).',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async orderAlertsSettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewOrderAlerts.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-order-alerts-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Get('order-alerts/history')
  @ApiOperation({
    summary: 'The history of one Order alerts setting of the Market (admin)',
    description:
      'Needs settings.order-alerts.view. The latest changes of one setting (`code`), newest first, at ' +
      'most `limit` (1 to 50, default 50). The next page: `before` set to the last version shown.',
  })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'before', required: false })
  @ApiOkResponse({ type: SettingHistoryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async orderAlertsHistory(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query('code') code?: unknown,
    @Query('limit') limit?: unknown,
    @Query('before') before?: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewOrderAlertsHistory.execute(context, {
      code,
      limit: limitOf(limit),
      ...(before === undefined ? {} : { before: beforeOf(before) }),
    });
    logRoute(
      this.#logger,
      'settings.view-order-alerts-history-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingHistoryBody(result.value);
  }

  @Put('order-alerts')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change the Order alerts page of the Market (admin)',
    description:
      'Needs settings.order-alerts.manage (protected); refused in an acting-as session. `changes` lists ' +
      'each changed setting once with the version the admin saw. All or nothing: a stale version ' +
      'of any of them is 409 settings.conflict. Each change is audited and, where reviewed, opens ' +
      'its own review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putOrderAlerts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeOrderAlerts.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-order-alerts-settings-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('admin-alerts')
  @ApiOperation({
    summary: 'The Admin alerts page of the Market (admin)',
    description:
      'Needs settings.admin-alerts.view (panel sound phase 1). admin-alerts-urgent (notice kinds in their fixed ' +
      'order, comma-separated, or none) and admin-alerts-rings (1 to 5). Each with its version (0 while ' +
      'the default is in force).',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async adminAlertsSettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewAdminAlerts.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-admin-alerts-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Get('admin-alerts/in-force')
  @ApiOperation({
    summary: 'Which notices are urgent in the admin panel now',
    description:
      'Any signed-in admin: the bell of every admin rings by it. Notice kinds and a number only. ' +
      'An unreadable store answers the launch list.',
  })
  @ApiOkResponse({ type: AdminAlertsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  async adminAlertsInForce(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.readAdminAlerts.execute(context, {});
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return adminAlertsBody(result.value);
  }

  @Get('admin-alerts/history')
  @ApiOperation({
    summary: 'The history of one Admin alerts setting of the Market (admin)',
    description:
      'Needs settings.admin-alerts.view. The latest changes of one setting (`code`), newest first, at ' +
      'most `limit` (1 to 50, default 50). The next page: `before` set to the last version shown.',
  })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'before', required: false })
  @ApiOkResponse({ type: SettingHistoryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async adminAlertsHistory(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query('code') code?: unknown,
    @Query('limit') limit?: unknown,
    @Query('before') before?: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewAdminAlertsHistory.execute(context, {
      code,
      limit: limitOf(limit),
      ...(before === undefined ? {} : { before: beforeOf(before) }),
    });
    logRoute(
      this.#logger,
      'settings.view-admin-alerts-history-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingHistoryBody(result.value);
  }

  @Put('admin-alerts')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change the Admin alerts page of the Market (admin)',
    description:
      'Needs settings.admin-alerts.manage (protected); refused in an acting-as session. `changes` lists ' +
      'each changed setting once with the version the admin saw. All or nothing: a stale version ' +
      'of any of them is 409 settings.conflict. Each change is audited and, where reviewed, opens ' +
      'its own review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putAdminAlerts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeAdminAlerts.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-admin-alerts-settings-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('sign-in-methods')
  @ApiOperation({
    summary: 'The buyer sign-in providers of the Market (admin)',
    description:
      'Needs settings.sign-in-methods.view. buyer-sign-in-google (off or on; on by default) and ' +
      'buyer-sign-in-facebook (off by default), with ' +
      'its version (0 while the default is in force). `methods` says for each provider whether the ' +
      'server is set up for it (its keys and the Market redirect URI; null: it cannot be told). ' +
      'The buyer site offers a provider only when it is on and set up. The email code and the ' +
      'password have no switch.',
  })
  @ApiOkResponse({ type: SignInMethodsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async signInMethods(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewSignInMethods.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-sign-in-methods-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return signInMethodsBody(result.value);
  }

  @Put('sign-in-methods')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_SIGN_IN_METHODS_STEP_UP)
  @ApiOperation({
    summary: 'Switch buyer sign-in providers on or off (admin)',
    description:
      'Needs settings.sign-in-methods.manage (protected); refused in an acting-as session. Every ' +
      'change needs a fresh two-step proof of this admin (`POST identity/admin/step-up/verify` ' +
      'for settings.sign-in-methods.change; without it 403 second-factor.required with ' +
      'details.actionKey). `changes` lists each changed switch once with the version the admin ' +
      'saw. All or nothing: a stale version is 409 settings.conflict. Live at once: a provider ' +
      'that is off is refused by the server too, also for a sign-in already on its way. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putSignInMethods(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeSignInMethods.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-sign-in-methods-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('food-data')
  @ApiOperation({
    summary: 'The Catalogue Allergen data entry page of the Market (admin)',
    description:
      'Needs settings.food-data.view (diet and allergen plan, DA1). food-entry-label-photo and ' +
      'food-entry-barcode (off or on; off by default; manual entry is always possible), ' +
      'food-low-sugar-max-g (0 to 50; 5), food-low-salt-max-mg (0 to 2000; 120), ' +
      'food-low-carb-max-g (0 to 50; 5) and food-free-from-coverage-percent (1 to 100; 50), ' +
      'each with its version (0 while the default is in force); labelRead says whether the ' +
      'label reading can work now and why not; barcodeAvailable is false while the barcode ' +
      'database licence is not cleared.',
  })
  @ApiOkResponse({ type: FoodDataSettingsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async foodDataSettings(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewFoodData.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-food-data-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return foodDataSettingsBody(result.value);
  }

  @Put('food-data')
  @HttpCode(200)
  @RequiresStepUp(SETTINGS_FOOD_DATA_STEP_UP)
  @ApiOperation({
    summary: 'Change the Allergen data entry page of the Market (admin)',
    description:
      'Needs settings.food-data.manage (protected); refused in an acting-as session. Every ' +
      'change needs a fresh two-step proof of this admin (`POST identity/admin/step-up/verify` ' +
      'for settings.food-data.change; without it 403 second-factor.required with ' +
      'details.actionKey). `changes` lists each changed setting once with the version the admin ' +
      'saw. All or nothing: a stale version is 409 settings.conflict and nothing is saved. A ' +
      'value outside its bounds is validation.failed; switching food-entry-barcode on while its ' +
      'licence is not cleared is validation.failed with code licence-pending. Each change is ' +
      'audited and, where reviewed, opens its own review request. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required or second-factor.enrolment-required',
  })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putFoodData(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = requestBody as { changes?: unknown; note?: unknown };
    const result = await this.changeFoodData.execute(context, { changes, note });
    logRoute(
      this.#logger,
      'settings.change-food-data-settings-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  @Get('ai')
  @ApiOperation({
    summary: 'The AI settings of the Market (admin)',
    description:
      'Needs settings.ai.view. ai-description-writer (off by default) with its version (0 while ' +
      "the default is in force). The writer's models are the Market's list for the write task " +
      'type (settings/admin/ai-models); the provider routes and keys are server configuration.',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async aiSettings(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewAi.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-ai-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('ai')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change one AI setting of the Market (admin)',
    description:
      'Needs the protected settings.ai.manage; refused in an acting-as session. The body names ' +
      'the setting and carries the version the admin saw: a stale edit is 409 settings.conflict. ' +
      'Audited with the previous and new value; asking for the value in force changes nothing. ' +
      'Switching the writer on needs a fresh two-step proof of this admin (`POST ' +
      'identity/admin/step-up/verify` for settings.ai-capability.resume; without it 403 ' +
      'second-factor.required with details.actionKey); switching it off needs none. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeAiSettingRequest })
  @ApiOkResponse({ type: SettingChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putAiSetting(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['code', 'value', 'expectedVersion', 'note']);
    if (invalid !== null) throw invalid;
    const { code, value, expectedVersion, note } = requestBody as {
      code?: unknown;
      value?: unknown;
      expectedVersion?: unknown;
      note?: unknown;
    };
    const result = await this.changeAi.execute(context, { code, value, expectedVersion, note });
    logRoute(
      this.#logger,
      'settings.change-ai-setting-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingChangeBody(result.value);
  }

  @Get('market-settings')
  @ApiOperation({
    summary: 'Every editable setting of the Market (admin)',
    description: 'Needs settings.list-paging.view. A setting with no change has version 0.',
  })
  @ApiOkResponse({ type: SettingsListBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async list(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-list-paging-setting-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value);
  }

  @Put('market-settings')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change one editable setting of the Market (admin)',
    description:
      'Needs settings.list-paging.manage; refused in an acting-as session. The body carries the ' +
      'version the admin saw: a stale edit is 409 settings.conflict. Audited; asking for the value ' +
      'already in force changes nothing. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeSettingRequest })
  @ApiOkResponse({ type: SettingChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['code', 'value', 'expectedVersion', 'note']);
    if (invalid !== null) throw invalid;
    const { code, value, expectedVersion, note } = requestBody as {
      code?: unknown;
      value?: unknown;
      expectedVersion?: unknown;
      note?: unknown;
    };
    const result = await this.change.execute(context, { code, value, expectedVersion, note });
    logRoute(
      this.#logger,
      'settings.change-list-paging-setting-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingChangeBody(result.value);
  }

  @Get('cart-mode')
  @ApiOperation({
    summary: 'The Cart mode setting of the Market (admin)',
    description:
      'Needs settings.cart-mode.view. multi-store (default) or single-store; version 0 while the ' +
      'default is in force. Only stores the choice; cart behaviour is not changed by it here.',
  })
  @ApiOkResponse({ type: SettingBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async cartMode(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewCartMode.execute(context, {});
    logRoute(
      this.#logger,
      'settings.view-cart-mode-setting-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsListBody(result.value).settings[0];
  }

  @Put('cart-mode')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change the Cart mode setting of the Market (admin)',
    description:
      'Needs settings.cart-mode.manage; refused in an acting-as session. The body carries the ' +
      'version the admin saw: a stale edit is 409 settings.conflict. Audited with the previous ' +
      'and new value; asking for the value already in force changes nothing. ' +
      REVIEWED,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ChangeCartModeRequest })
  @ApiOkResponse({ type: SettingChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'settings.conflict' })
  async putCartMode(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['value', 'expectedVersion', 'note']);
    if (invalid !== null) throw invalid;
    const { value, expectedVersion, note } = requestBody as {
      value?: unknown;
      expectedVersion?: unknown;
      note?: unknown;
    };
    const result = await this.changeCartMode.execute(context, {
      code: CART_MODE_CODE,
      value,
      expectedVersion,
      note,
    });
    logRoute(
      this.#logger,
      'settings.change-cart-mode-setting-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingChangeBody(result.value);
  }

  @Get('list-paging')
  @ApiOperation({
    summary: 'How lists page in the admin panel',
    description: 'Any signed-in admin. An unreadable store answers prev-next.',
  })
  @ApiOkResponse({ type: ListPagingBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  async paging(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.listPaging.execute(context, {});
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return listPagingBody(result.value);
  }
}

/** How lists page, for the seller panel. */
@ApiTags('settings')
@RoutePopulation('seller')
@ReadsSession()
@Controller('settings/seller')
export class SellerSettingsController {
  readonly #logger = new Logger('SellerSettingsController');

  constructor(private readonly listPaging: ReadListPaging) {}

  @Get('list-paging')
  @ApiOperation({
    summary: 'How lists page in the seller panel',
    description: 'Any signed-in seller user. An unreadable store answers prev-next.',
  })
  @ApiOkResponse({ type: ListPagingBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  async paging(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.listPaging.execute(context, {});
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return listPagingBody(result.value);
  }
}

/** What the buyer site's footer shows from settings; no session is read. */
@ApiTags('settings')
@RoutePopulation('customer')
@Controller('settings/public')
export class PublicSettingsController {
  constructor(
    private readonly footer: ReadPublicFooterDetails,
    private readonly listing: ReadPublicStorefrontListing,
    private readonly foodData: ReadFoodDataSettings,
  ) {}

  @Get('food-display')
  @ApiOperation({
    summary: 'Whether the buyer site shows diet and allergen data (public)',
    description:
      'No session needed. Settings › Allergen data entry › Buyer site switch of the Market ' +
      '(food-buyer-display): when false the buyer site shows no diet or allergen data and no ' +
      'Food preferences page. An unreadable store answers false. texts: the food warning texts ' +
      'an admin replaced (Settings › Food data › Buyer warning texts).',
  })
  @ApiOkResponse({ type: FoodDisplayBody })
  async foodDisplay(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FoodDisplayBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.foodData.execute(context, {});
    // The use case never fails (its error type is never); the safe value is off.
    const settings = result.ok ? result.value : FOOD_DATA_SAFE_SETTINGS;
    return {
      enabled: settings.buyerDisplay,
      texts: settings.buyerDisplay ? { ...settings.buyerTexts } : {},
    };
  }

  @Get('footer')
  @ApiOperation({
    summary: 'The footer social links and Business details (public)',
    description:
      'No session needed. Only the networks switched on AND with a link, in a fixed order; the ' +
      'ABN as eleven digits, the legal and trading names and the address (all five parts or null) ' +
      'from Settings › General › Business details, each null when not set. An unreadable store ' +
      'answers no links and no details.',
  })
  @ApiOkResponse({ type: FooterDetailsBody })
  async footerDetails(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.footer.execute(context, {});
    // The use case never fails (its error type is never).
    return footerDetailsBody(result.ok ? result.value : NO_FOOTER_DETAILS);
  }

  @Get('storefront-listing')
  @ApiOperation({
    summary: 'How the product pages bring more products (public)',
    description:
      'No session needed. The loading style, products per load, automatic loads before the ' +
      'button and the page cap of the Market. An unreadable store answers the numbered pages.',
  })
  @ApiOkResponse({ type: StorefrontListingBody })
  async storefrontListing(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.listing.execute(context, {});
    // The use case never fails (its error type is never); the safe value is the numbered pages.
    return storefrontListingBody(result.ok ? result.value : STOREFRONT_LISTING_SAFE);
  }
}
