import {
  Body,
  Controller,
  Delete,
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
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CastHelpfulVote } from '../application/use-cases/cast-helpful-vote.use-case';
import { RemoveHelpfulVote } from '../application/use-cases/remove-helpful-vote.use-case';
import { ReportReviewAsBuyer } from '../application/use-cases/report-review-as-buyer.use-case';
import { RequiresStepUp } from '../../../platform/authz';
import { ListModerationQueue } from '../application/use-cases/list-moderation-queue.use-case';
import { ModerateReview } from '../application/use-cases/moderate-review.use-case';
import { RemoveReview } from '../application/use-cases/remove-review.use-case';
import { ViewModerationReview } from '../application/use-cases/view-moderation-review.use-case';
import { DeleteProductReview } from '../application/use-cases/delete-product-review.use-case';
import { EditProductReview } from '../application/use-cases/edit-product-review.use-case';
import { ListMyReviews } from '../application/use-cases/list-my-reviews.use-case';
import { ListProductReviews } from '../application/use-cases/list-product-reviews.use-case';
import { ListToReview } from '../application/use-cases/list-to-review.use-case';
import { RateSellerOrder } from '../application/use-cases/rate-seller-order.use-case';
import { SubmitProductReview } from '../application/use-cases/submit-product-review.use-case';
import { ViewCardRatings } from '../application/use-cases/view-card-ratings.use-case';
import { ViewProductSummary } from '../application/use-cases/view-product-summary.use-case';
import { ViewSellerSummary } from '../application/use-cases/view-seller-summary.use-case';
import { EXPORT_FORMATS, writeChunks } from '../../../platform/list-export';
import { ExportModerationReviews } from '../application/use-cases/export-moderation-reviews.use-case';
import { QueryModerationReviews } from '../application/use-cases/query-moderation-reviews.use-case';
import {
  MODERATION_EXPORT_COLUMNS,
  MODERATION_LIST_VIEWS,
  MODERATION_SORT_KEYS,
} from '../domain/moderation-list';
import { closedBody, closedQuery, fail, refusal } from './http-answers';
import {
  DeletedReviewBody,
  HelpfulVoteBody,
  helpfulVoteBody,
  ModerateRequest,
  ModerationDetailBody,
  moderationDetailBody,
  ModerationQueueBody,
  moderationQueueBody,
  EditReviewRequest,
  MyReviewsBody,
  myReviewsBody,
  OwnReviewBody,
  OwnSellerRatingBody,
  ownReviewBody,
  ownSellerRatingBody,
  ProductReviewsBody,
  productReviewsBody,
  ProductSummaryBody,
  CardRatingsBody,
  cardRatingsBody,
  productSummaryBody,
  RateSellerOrderRequest,
  SellerSummaryBody,
  sellerSummaryBody,
  SubmitReviewRequest,
  SubmittedReviewBody,
  submittedReviewBody,
  ToReviewBody,
  toReviewBody,
  ModerationListBody,
  moderationListBody,
  BuyerReportRequest,
  BuyerReportedBody,
} from './reviews.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

function logRoute(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  // Ids and codes only: a review's text is never logged.
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * The signed-in buyer's own reviews and ratings. Thin adapters: the buyer comes from the session,
 * never from the request; refused in an acting-as session. Every answer is `Cache-Control:
 * no-store`.
 */
@ApiTags('reviews')
@RoutePopulation('customer')
@ReadsSession()
@Controller('reviews')
export class BuyerReviewsController {
  readonly #logger = new Logger('BuyerReviewsController');

  constructor(
    private readonly toReview: ListToReview,
    private readonly mine: ListMyReviews,
    private readonly submit: SubmitProductReview,
    private readonly edit: EditProductReview,
    private readonly remove: DeleteProductReview,
    private readonly rate: RateSellerOrder,
    private readonly castVote: CastHelpfulVote,
    private readonly removeVote: RemoveHelpfulVote,
    private readonly reportAsBuyer: ReportReviewAsBuyer,
  ) {}

  @Get('me/to-review')
  @ApiOperation({
    summary: 'What the buyer can still review or rate',
    description:
      'Delivered products and seller orders inside the Market review window that have no review ' +
      'or rating yet. Answers reviews.disabled (404) while reviews are off.',
  })
  @ApiOkResponse({ type: ToReviewBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async toReviewList(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.toReview.execute(context, {});
    logRoute(
      this.#logger,
      'reviews.list-to-review-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return toReviewBody(result.value);
  }

  @Get('me')
  @ApiOperation({ summary: "The buyer's own reviews and seller ratings, newest first" })
  @ApiOkResponse({ type: MyReviewsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async myReviews(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.mine.execute(context, {});
    logRoute(
      this.#logger,
      'reviews.list-my-reviews-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return myReviewsBody(result.value);
  }

  @Post('products')
  @ApiOperation({
    summary: 'Review a product the buyer received',
    description:
      'Verified buyers only: the account has a delivered seller order with the product, inside ' +
      'the Market review window. A clean text publishes at once; a flagged one is held for a ' +
      'human. One review per product: a second call records a later purchase (200, ' +
      '`purchase-recorded`) or answers reviews.already-reviewed (409). Rating 1 to 5; title and ' +
      'body optional.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SubmitReviewRequest })
  @ApiCreatedResponse({ type: SubmittedReviewBody })
  @ApiOkResponse({ type: SubmittedReviewBody, description: 'outcome purchase-recorded' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, reviews.not-eligible or reviews.own-store',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'reviews.window-closed or reviews.already-reviewed',
  })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'reviews.rate-limited' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async submitReview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'productId',
      'rating',
      'title',
      'body',
      'anonymous',
      'locale',
      'tags',
    ]);
    if (invalid !== null) throw invalid;
    const result = await this.submit.execute(context, requestBody as Record<string, unknown>);
    logRoute(
      this.#logger,
      'reviews.submit-product-review-route',
      context,
      result.ok ? result.value.outcome : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    response.status(result.value.outcome === 'purchase-recorded' ? 200 : 201);
    return submittedReviewBody(result.value);
  }

  @Patch('products/:id')
  @ApiOperation({
    summary: "Edit the buyer's own review",
    description:
      'Up to the Market edit window after the first submit. Only the fields sent ' +
      'change; null clears the title or the body. A flagged text puts the review on hold.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: EditReviewRequest })
  @ApiOkResponse({ type: OwnReviewBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled or reviews.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'reviews.not-editable or reviews.edit-window-closed',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async editReview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'rating',
      'title',
      'body',
      'anonymous',
      'tags',
    ]);
    if (invalid !== null) throw invalid;
    const result = await this.edit.execute(context, {
      ...(requestBody as Record<string, unknown>),
      reviewId: id,
    });
    logRoute(
      this.#logger,
      'reviews.edit-product-review-route',
      context,
      result.ok ? 'edited' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return ownReviewBody(result.value);
  }

  @Delete('products/:id')
  @HttpCode(200)
  @ApiOperation({
    summary: "Delete the buyer's own review",
    description:
      'At any time. The review leaves the public page and its text is cleared; the row stays ' +
      'so the rating history is honest. Deleting twice answers the same. A review a moderator ' +
      'hid or removed can be deleted too (the text goes), but cannot then be written again.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: DeletedReviewBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled or reviews.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async deleteReview(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.remove.execute(context, { reviewId: id });
    logRoute(
      this.#logger,
      'reviews.delete-product-review-route',
      context,
      result.ok ? 'deleted' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { id: result.value.id, status: result.value.status };
  }

  @Put('products/:publicId/helpful')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark a published review helpful',
    description:
      'Once per review (voting twice is one vote). Not on your own review, not by a member of ' +
      "the seller's team, and at most the Market's daily limit. The answer is the count and " +
      'whether you now have a vote. Answers reviews.disabled (404) while reviews are off.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'publicId', description: 'The id the public list shows.' })
  @ApiOkResponse({ type: HelpfulVoteBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf or reviews.own-review',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled or reviews.not-found' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'reviews.rate-limited' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async markHelpful(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('publicId') publicId: string,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.castVote.execute(context, { reviewId: publicId });
    logRoute(
      this.#logger,
      'reviews.cast-helpful-vote-route',
      context,
      result.ok ? 'voted' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return helpfulVoteBody(result.value);
  }

  @Delete('products/:publicId/helpful')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take back a helpful vote',
    description: 'Taking back a vote you never cast answers the same as taking it back.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'publicId', description: 'The id the public list shows.' })
  @ApiOkResponse({ type: HelpfulVoteBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled or reviews.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async unmarkHelpful(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('publicId') publicId: string,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.removeVote.execute(context, { reviewId: publicId });
    logRoute(
      this.#logger,
      'reviews.remove-helpful-vote-route',
      context,
      result.ok ? 'removed' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return helpfulVoteBody(result.value);
  }

  @Post('products/:publicId/report')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Report a review to the moderators',
    description:
      'Any signed-in buyer, once per review (repeating it answers the same), with a reason code ' +
      "from the Market's list. Never on your own review or by a member of the seller's team, at " +
      "most 20 reports a day. The review stays visible; once the Market's number of buyers has " +
      'reported it, it goes to the moderators. The answer never says whether it did. Answers ' +
      'reviews.disabled (404) while reviews or buyer reports are off.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'publicId', description: 'The id the public list shows.' })
  @ApiBody({ type: BuyerReportRequest })
  @ApiOkResponse({ type: BuyerReportedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, reviews.own-review or reviews.own-store',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled or reviews.not-found' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'reviews.rate-limited' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async reportReview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('publicId') publicId: string,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['reasonCode']);
    if (invalid !== null) throw invalid;
    const result = await this.reportAsBuyer.execute(context, {
      ...(requestBody as Record<string, unknown>),
      reviewId: publicId,
    });
    logRoute(
      this.#logger,
      'reviews.report-review-as-buyer-route',
      context,
      result.ok ? 'reported' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Post('seller-orders/:sellerOrderId/rating')
  @ApiOperation({
    summary: 'Rate a delivered seller order',
    description:
      'Once per seller order, inside the Market review window after delivery. Satisfaction 1 to ' +
      '5, as described yes or no, arrived ok yes or no, and (only when it did not arrive ok) a ' +
      'reason code. There is no question about timeliness and the courier is never rated.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ type: RateSellerOrderRequest })
  @ApiCreatedResponse({ type: OwnSellerRatingBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, reviews.not-eligible or reviews.own-store',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'reviews.window-closed or reviews.already-rated',
  })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'reviews.rate-limited' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async rateOrder(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('sellerOrderId') sellerOrderId: string,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'satisfaction',
      'asDescribed',
      'arrivedOk',
      'reasonCode',
    ]);
    if (invalid !== null) throw invalid;
    const result = await this.rate.execute(context, {
      ...(requestBody as Record<string, unknown>),
      sellerOrderId,
    });
    logRoute(
      this.#logger,
      'reviews.rate-seller-order-route',
      context,
      result.ok ? 'rated' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return ownSellerRatingBody(result.value);
  }
}

/**
 * The public reads: published reviews of a product and the two summaries. No session is read; the
 * Market is the request's. In the default per-origin rate-limit class.
 */
@ApiTags('reviews')
@RoutePopulation('customer')
@Controller('reviews')
export class PublicReviewsController {
  readonly #logger = new Logger('PublicReviewsController');

  constructor(
    private readonly list: ListProductReviews,
    private readonly productSummary: ViewProductSummary,
    private readonly cardRatings: ViewCardRatings,
    private readonly sellerSummary: ViewSellerSummary,
  ) {}

  @Get('products/:productId')
  @ApiOperation({
    summary: 'The published reviews of a product (public)',
    description:
      'No session needed. Published reviews only, newest first, one page at a time (the Market page size). ' +
      'Authors show their short name read now, "Verified buyer" when they chose to be anonymous, ' +
      'or "Former customer" once their account was deleted. Answers reviews.disabled (404) while ' +
      'reviews are off.',
  })
  @ApiParam({ name: 'productId', format: 'uuid' })
  @ApiQuery({ name: 'stars', required: false, description: '1 to 5: only reviews of that rating.' })
  @ApiQuery({
    name: 'sort',
    required: false,
    description: '`recent` (default) or `helpful` (most helpful first).',
  })
  @ApiQuery({ name: 'cursor', required: false, description: 'The `nextCursor` of the last page.' })
  @ApiQuery({
    name: 'tag',
    required: false,
    description: 'One quick tag the Market offers: only reviews carrying it.',
  })
  @ApiQuery({
    name: 'photos',
    required: false,
    description: '`with`: only reviews with a photo (refused while the Market has photos off).',
  })
  @ApiOkResponse({ type: ProductReviewsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async productReviews(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Query() query: Record<string, unknown>,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const unknown = closedQuery(query, ['stars', 'sort', 'cursor', 'tag', 'photos']);
    if (unknown !== null) throw unknown;
    const result = await this.list.execute(context, {
      productId,
      stars: query.stars,
      sort: query.sort,
      cursor: query.cursor,
      tag: query.tag,
      photos: query.photos,
    });
    logRoute(
      this.#logger,
      'reviews.list-product-reviews-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return productReviewsBody(result.value);
  }

  @Get('products/:productId/summary')
  @ApiOperation({
    summary: 'The star summary of a product (public)',
    description: 'Across sellers, from the first review. Hundredths of a star and a 1-5 histogram.',
  })
  @ApiParam({ name: 'productId', format: 'uuid' })
  @ApiOkResponse({ type: ProductSummaryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async productSummaryRoute(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Query() query: Record<string, unknown>,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const unknown = closedQuery(query, []);
    if (unknown !== null) throw unknown;
    const result = await this.productSummary.execute(context, { productId });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return productSummaryBody(result.value);
  }

  @Get('product-ratings')
  @ApiOperation({
    summary: 'The star average and count of the products on a page of cards (public)',
    description:
      'No session needed. `ids` is a comma list of at most 48 product ids. A product without a ' +
      'published review is left out, so a card shows nothing for it. Answers reviews.disabled ' +
      '(404) while reviews are off.',
  })
  @ApiQuery({ name: 'ids', required: true, description: 'Comma list of product ids (1 to 48).' })
  @ApiOkResponse({ type: CardRatingsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async cardRatingsRoute(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const unknown = closedQuery(query, ['ids']);
    if (unknown !== null) throw unknown;
    const result = await this.cardRatings.execute(context, { ids: query.ids });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return cardRatingsBody(result.value);
  }

  @Get('sellers/:sellerId/summary')
  @ApiOperation({
    summary: 'The rated-order summary of a seller (public)',
    description:
      'Carries the count of rated seller orders and the Market minimum; the web decides whether ' +
      'to show it.',
  })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiOkResponse({ type: SellerSummaryBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.disabled' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'reviews.unavailable' })
  async sellerSummaryRoute(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('sellerId') sellerId: string,
    @Query() query: Record<string, unknown>,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const unknown = closedQuery(query, []);
    if (unknown !== null) throw unknown;
    const result = await this.sellerSummary.execute(context, { sellerId });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerSummaryBody(result.value);
  }
}

const MODERATE_STEP_UP_NOTE =
  'Needs a fresh two-step proof of this admin for reviews.review.moderate (`POST ' +
  'identity/admin/step-up/verify`); without it 403 second-factor.required with details.actionKey. ' +
  'The proof is spent by the change. Refused in an acting-as session. Audited with codes only.';

const MODERATE_FORBIDDEN =
  'access.denied, request.csrf, second-factor.required (details.actionKey) or second-factor.enrolment-required';

const MODERATE_CONFLICT =
  'reviews.not-moderatable: the review is not in a status the action applies to, or another ' +
  'moderator moved it first';

/**
 * The moderator queue (package 2): held, reported and actioned reviews, and the actions on them.
 * Works whether the Market switch is on or off. A review's text appears here for the moderator
 * only, never in a log, audit row or event. The author is never named. Every answer is
 * `Cache-Control: no-store`.
 */
@ApiTags('reviews')
@RoutePopulation('admin')
@ReadsSession()
@Controller('reviews/admin/moderation')
export class AdminModerationController {
  readonly #logger = new Logger('AdminModerationController');

  constructor(
    private readonly list: ListModerationQueue,
    private readonly view: ViewModerationReview,
    private readonly moderate: ModerateReview,
    private readonly remove: RemoveReview,
    private readonly query: QueryModerationReviews,
    private readonly exportReviews: ExportModerationReviews,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The moderator queue (admin)',
    description:
      'Needs reviews.moderation.queue. Tabs: held, reported, actioned. Newest submitted first, ' +
      '25 per page (limit up to 50), with counts per tab.',
  })
  @ApiQuery({ name: 'tab', required: false, enum: ['held', 'reported', 'actioned'] })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({ type: ModerationQueueBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async queue(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const unknown = closedQuery(query, ['tab', 'cursor', 'limit']);
    if (unknown !== null) throw unknown;
    const limit = query.limit;
    const result = await this.list.execute(context, {
      ...(query.tab === undefined ? {} : { tab: query.tab }),
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      ...(limit === undefined
        ? {}
        : { limit: typeof limit === 'string' && /^\d{1,3}$/.test(limit) ? Number(limit) : NaN }),
    });
    logRoute(
      this.#logger,
      'reviews.list-moderation-queue-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return moderationQueueBody(result.value);
  }

  // Before `:reviewId`, so `list` and `export` are never read as a review id.
  @Get('list')
  @ApiOperation({
    summary: 'The moderation queue as a super list (admin)',
    description:
      'Needs reviews.moderation.queue. Views (all, held, reported, actioned) with counts, filters ' +
      '(minRating/maxRating 1 to 5, sellerId, reportReason of an open report, q = a review, Offer ' +
      'or product id or text in the title or review, from/to submitted), sort (submitted or rating, ' +
      'with direction; newest first by default), page numbers with a total (`paging=pages`, ' +
      'default) or Previous/Next without one (`paging=prev-next`), and each row’s actions (open, ' +
      'publish, hide, restore, dismiss-reports, remove, by the caller’s keys and the status). No ' +
      'bulk action: each moderation needs the admin’s two-step proof. Never the author. The older ' +
      'cursor route keeps its answer.',
  })
  @ApiQuery({ name: 'view', required: false, enum: MODERATION_LIST_VIEWS })
  @ApiQuery({ name: 'minRating', required: false })
  @ApiQuery({ name: 'maxRating', required: false })
  @ApiQuery({ name: 'sellerId', required: false })
  @ApiQuery({ name: 'reportReason', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'from', required: false, description: 'Submitted at or after (ISO instant).' })
  @ApiQuery({ name: 'to', required: false, description: 'Submitted before (ISO instant).' })
  @ApiQuery({ name: 'sort', required: false, enum: MODERATION_SORT_KEYS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiOkResponse({ type: ModerationListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async listRows(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.query.execute(context, numbersOf(query));
    logRoute(
      this.#logger,
      'reviews.query-moderation-reviews-route',
      context,
      result.ok ? 'listed' : result.error.code,
    );
    if (!result.ok) throw refusal({ ...result.error }, context, this.#logger);
    return moderationListBody(result.value);
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export the moderation list as a file (admin)',
    description:
      'Needs reviews.moderation.queue. `format` is csv (default) or xlsx. `columns` is the ' +
      `comma-separated optional columns in the order shown (${MODERATION_EXPORT_COLUMNS.join(', ')}); ` +
      'rating, title, review, status, open reports and submitted are always there. The reviews ' +
      'are `ids` (comma-separated, at most 200; an id that is not in a queue view refuses the ' +
      'whole file as not found) or the selector keys of the list, at most 10,000 (more: ' +
      'batch.too-large with the total). With `ids` the selector keys are ignored and the file ' +
      'keeps the order of the ids. Never the author. CSV: a text cell that starts with = + - @ ' +
      'gets a leading quote. XLSX: every cell is a string value.',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiOkResponse({
    description: 'review-moderation-<date>.csv or review-moderation-<date>.xlsx, as an attachment',
  })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.not-found' })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportReviews.execute(context, { ...query });
    logRoute(
      this.#logger,
      'reviews.export-moderation-reviews-route',
      context,
      result.ok ? 'export' : result.error.code,
    );
    if (!result.ok) {
      const error =
        result.error.code === 'batch.too-large'
          ? fail(413, 'batch.too-large', {
              max: result.error.max,
              ...(result.error.total === undefined ? {} : { total: result.error.total }),
            })
          : refusal({ ...result.error }, context, this.#logger);
      response
        .status(error.getStatus())
        .setHeader('Cache-Control', 'no-store')
        .json(error.getResponse());
      return;
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#logger.warn({
        msg: 'reviews.export-moderation-reviews',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Get(':reviewId')
  @ApiOperation({
    summary: 'One review for a moderator (admin)',
    description:
      'Needs reviews.moderation.queue. The review with its open report reasons, signal codes, ' +
      'its history and the actions that apply now.',
  })
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiOkResponse({ type: ModerationDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.not-found' })
  async detail(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('reviewId') reviewId: string,
    @Query() query: Record<string, unknown>,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const unknown = closedQuery(query, []);
    if (unknown !== null) throw unknown;
    const result = await this.view.execute(context, { reviewId });
    logRoute(
      this.#logger,
      'reviews.view-moderation-review-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return moderationDetailBody(result.value);
  }

  private async act(
    action: 'publish' | 'hide' | 'restore' | 'dismiss-reports' | 'remove',
    context: CallContext,
    request: Request,
    response: Response,
    reviewId: string,
    requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['reasonCode']);
    if (invalid !== null) throw invalid;
    const { reasonCode } = requestBody as { reasonCode?: unknown };
    const useCase = action === 'remove' ? this.remove : this.moderate;
    const result = await useCase.execute(context, { reviewId, action, reasonCode });
    logRoute(
      this.#logger,
      `reviews.${action}-review-route`,
      context,
      result.ok ? 'done' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return moderationDetailBody(result.value);
  }

  @Post(':reviewId/publish')
  @HttpCode(200)
  @RequiresStepUp('reviews.review.moderate')
  @ApiOperation({
    summary: 'Publish a held review (admin)',
    description: `Needs reviews.moderation.moderate. Reason: checked-ok. ${MODERATE_STEP_UP_NOTE}`,
  })
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiHeader(CSRF)
  @ApiBody({ type: ModerateRequest })
  @ApiOkResponse({ type: ModerationDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: MODERATE_FORBIDDEN })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.not-found' })
  @ApiConflictResponse({ ...ERROR, description: MODERATE_CONFLICT })
  publish(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('reviewId') reviewId: string,
    @Body() requestBody: unknown,
  ) {
    return this.act('publish', context, request, response, reviewId, requestBody);
  }

  @Post(':reviewId/hide')
  @HttpCode(200)
  @RequiresStepUp('reviews.review.moderate')
  @ApiOperation({
    summary: 'Hide a review, reversibly (admin)',
    description:
      'Needs reviews.moderation.moderate. A closed reason: personal-information, abusive, ' +
      'irrelevant, not-a-purchase, extortion, incentivised, spam or other. There is no reason for a negative ' +
      `review or a seller request: a true negative review is never hidden. ${MODERATE_STEP_UP_NOTE}`,
  })
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiHeader(CSRF)
  @ApiBody({ type: ModerateRequest })
  @ApiOkResponse({ type: ModerationDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: MODERATE_FORBIDDEN })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.not-found' })
  @ApiConflictResponse({ ...ERROR, description: MODERATE_CONFLICT })
  hide(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('reviewId') reviewId: string,
    @Body() requestBody: unknown,
  ) {
    return this.act('hide', context, request, response, reviewId, requestBody);
  }

  @Post(':reviewId/restore')
  @HttpCode(200)
  @RequiresStepUp('reviews.review.moderate')
  @ApiOperation({
    summary: 'Restore a hidden review (admin)',
    description: `Needs reviews.moderation.moderate. Reason: reinstated or hidden-in-error. A removed review stays removed. ${MODERATE_STEP_UP_NOTE}`,
  })
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiHeader(CSRF)
  @ApiBody({ type: ModerateRequest })
  @ApiOkResponse({ type: ModerationDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: MODERATE_FORBIDDEN })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.not-found' })
  @ApiConflictResponse({ ...ERROR, description: MODERATE_CONFLICT })
  restore(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('reviewId') reviewId: string,
    @Body() requestBody: unknown,
  ) {
    return this.act('restore', context, request, response, reviewId, requestBody);
  }

  @Post(':reviewId/remove')
  @HttpCode(200)
  @RequiresStepUp('reviews.review.moderate')
  @ApiOperation({
    summary: 'Remove a review for illegal, defamatory or private content (admin)',
    description:
      'Needs reviews.moderation.remove (protected). Reason: illegal, defamatory, ' +
      `personal-information or abusive. Not reversible. ${MODERATE_STEP_UP_NOTE}`,
  })
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiHeader(CSRF)
  @ApiBody({ type: ModerateRequest })
  @ApiOkResponse({ type: ModerationDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: MODERATE_FORBIDDEN })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.not-found' })
  @ApiConflictResponse({ ...ERROR, description: MODERATE_CONFLICT })
  removeReview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('reviewId') reviewId: string,
    @Body() requestBody: unknown,
  ) {
    return this.act('remove', context, request, response, reviewId, requestBody);
  }

  @Post(':reviewId/dismiss-reports')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Dismiss the open reports of a review (admin)',
    description:
      'Needs reviews.moderation.moderate. Reason: not-against-policy or duplicate. Changes no ' +
      'status and needs no two-step proof. Audited with codes only.',
  })
  @ApiParam({ name: 'reviewId', format: 'uuid' })
  @ApiHeader(CSRF)
  @ApiBody({ type: ModerateRequest })
  @ApiOkResponse({ type: ModerationDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'reviews.not-found' })
  @ApiConflictResponse({ ...ERROR, description: MODERATE_CONFLICT })
  dismissReports(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('reviewId') reviewId: string,
    @Body() requestBody: unknown,
  ) {
    return this.act('dismiss-reports', context, request, response, reviewId, requestBody);
  }
}

/** `page` and `pageSize` become numbers (or -1, which the use case refuses). */
function numbersOf(query: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (value !== undefined) {
      out[key] = typeof value === 'string' && /^[0-9]{1,6}$/.test(value) ? Number(value) : -1;
    }
  }
  return out;
}
