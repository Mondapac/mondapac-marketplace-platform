import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Post,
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
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { AdminDietReviewApprove } from '../application/use-cases/admin-diet-review-approve.use-case';
import { AdminDietReviewReject } from '../application/use-cases/admin-diet-review-reject.use-case';
import { AdminDietReviewView } from '../application/use-cases/admin-diet-review-view.use-case';
import { AdminDietReviewsList } from '../application/use-cases/admin-diet-reviews-list.use-case';
import {
  DIET_REVIEW_REASONS,
  DIET_REVIEW_REJECT_REASONS,
  DIET_REVIEW_STATUSES,
} from '../domain/diet-review';
import {
  DietReviewApproveRequest,
  DietReviewDecidedDto,
  DietReviewRejectRequest,
  DietReviewsListDto,
  DietReviewViewDto,
} from './diet-review.dto';
import { closedBody, numericQuery, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

/**
 * The HTTP status of each refusal of the Diet review routes: a malformed request is 400; an
 * unknown row 404; a decision on a row that moved on 409; the decider's own revision 403; a
 * missing dependency 503.
 */
export const DIET_REVIEW_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'diet-review.not-found': 404,
  'diet-review.not-open': 409,
  'conflict.stale': 409,
  'diet-review.own-submission': 403,
  'access.unavailable': 503,
});

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

/**
 * The Diet review queue over HTTP (diet and allergen DA2): list and read the rows, approve or
 * reject one. Admin routes read the admin session (`@ReadsSession`), so decisions need the CSRF
 * token and the admin panel's origin; JSON only, closed bodies. A thin adapter: one use case does
 * the work through its gate. Each route logs its outcome code, the Market and the correlation id
 * only (never a food value or the note).
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@Controller('catalog/admin/diet-reviews')
export class DietReviewController {
  readonly #logger = new Logger('DietReviewController');

  constructor(
    private readonly listReviews: AdminDietReviewsList,
    private readonly viewReview: AdminDietReviewView,
    private readonly approveReview: AdminDietReviewApprove,
    private readonly rejectReview: AdminDietReviewReject,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the Diet review queue',
    description:
      'Needs catalog.product.view. `sort` (opened | decided), `direction` (asc default), `page` ' +
      '(1 to 20), `pageSize` (1 to 50) and `paging` (the Market "List paging" setting; `pages` ' +
      'gives `total`). Filters compose. `totalOpen` is the tab count. Codes and names only: no ' +
      'food value, never the note.',
  })
  @ApiQuery({ name: 'status', required: false, enum: [...DIET_REVIEW_STATUSES, 'all'] })
  @ApiQuery({
    name: 'reasons',
    required: false,
    description: `Comma-separated, any of: ${DIET_REVIEW_REASONS.join(', ')}.`,
  })
  @ApiQuery({ name: 'sellerId', required: false, description: "One seller's products (uuid)." })
  @ApiQuery({ name: 'scope', required: false, enum: ['platform', 'seller'] })
  @ApiQuery({ name: 'sort', required: false, enum: ['opened', 'decided'] })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false, description: 'Page number, 1 to 20.' })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 50, default 25.' })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: DietReviewsListDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<DietReviewsListDto> {
    const result = await this.listReviews.execute(context, numericQuery(query));
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as DietReviewsListDto)
      : refusalWith(DIET_REVIEW_STATUS, result.error, response, context);
    return this.settle('catalog.admin-diet-reviews-list', context, outcome);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read one row of the Diet review queue',
    description:
      'Needs catalog.product.view. The row in any status with the food facts of the revision ' +
      'it is about, plus `note` for a caller holding catalog.product.approve. Another ' +
      "Market's row is diet-review.not-found.",
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: DietReviewViewDto })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'diet-review.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ): Promise<DietReviewViewDto> {
    const result = await this.viewReview.execute(context, { id });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as DietReviewViewDto)
      : refusalWith(DIET_REVIEW_STATUS, result.error, response, context);
    return this.settle('catalog.admin-diet-review-view', context, outcome);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Approve the food facts of a Diet review row',
    description:
      'Needs catalog.product.approve; refused in a Login-as-Seller session. The facts read as ' +
      'the label: their "free from" facts and diet labels show from now on. Body ' +
      '`{ version, note? }` (note 1 to 2000 characters, never shown to the seller).',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: DietReviewApproveRequest })
  @ApiOkResponse({ type: DietReviewDecidedDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or diet-review.own-submission',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'diet-review.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'diet-review.not-open or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async approve(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DietReviewDecidedDto> {
    const input = closedBody(request, body, ['version'], ['note']);
    let outcome: DietReviewDecidedDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.approveReview.execute(context, {
        id,
        version: input.version,
        ...(Object.hasOwn(input, 'note') ? { note: input.note } : {}),
      });
      outcome = result.ok
        ? { ...result.value }
        : refusalWith(DIET_REVIEW_STATUS, result.error, response, context);
    }
    return this.settle('catalog.diet-review-approve', context, outcome);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Reject the food facts of a Diet review row',
    description:
      'Needs catalog.product.approve; refused in a Login-as-Seller session. The "free from" ' +
      'facts and diet labels stay hidden until the seller publishes changed facts. Body ' +
      `\`{ version, reason (${DIET_REVIEW_REJECT_REASONS.join(' | ')}), note? }\`.`,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: DietReviewRejectRequest })
  @ApiOkResponse({ type: DietReviewDecidedDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or diet-review.own-submission',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'diet-review.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'diet-review.not-open or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async reject(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DietReviewDecidedDto> {
    const input = closedBody(request, body, ['version', 'reason'], ['note']);
    let outcome: DietReviewDecidedDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.rejectReview.execute(context, {
        id,
        version: input.version,
        reason: input.reason,
        ...(Object.hasOwn(input, 'note') ? { note: input.note } : {}),
      });
      outcome = result.ok
        ? { ...result.value }
        : refusalWith(DIET_REVIEW_STATUS, result.error, response, context);
    }
    return this.settle('catalog.diet-review-reject', context, outcome);
  }

  private settle<T extends object>(
    msg: string,
    context: CallContext,
    outcome: T | HttpException,
  ): T {
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg,
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
