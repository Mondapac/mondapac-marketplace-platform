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
  ApiPayloadTooLargeResponse,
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
import { AdminDietReviewsBulkApprove } from '../application/use-cases/admin-diet-reviews-bulk-approve.use-case';
import { AdminDietReviewsExport } from '../application/use-cases/admin-diet-reviews-export.use-case';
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
  DietReviewsBulkApproveDto,
  DietReviewsBulkApproveRequest,
  DietReviewsListDto,
  DietReviewViewDto,
} from './diet-review.dto';
import { closedBody, numericQuery, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';
import { writeChunks } from './write-chunks';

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
  'batch.too-large': 413,
  'access.unavailable': 503,
});

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

const LIST_QUERIES = [
  { name: 'status', enum: [...DIET_REVIEW_STATUSES, 'all'], description: '`open` by default.' },
  {
    name: 'reasons',
    description: `Comma-separated, any of: ${DIET_REVIEW_REASONS.join(', ')}.`,
  },
  { name: 'sellerId', description: "One seller's products (uuid)." },
  { name: 'scope', enum: ['platform', 'seller'] },
  { name: 'openedFrom', description: 'ISO 8601 instant; opened at or after it (inclusive).' },
  { name: 'openedTo', description: 'ISO 8601 instant; opened before it (exclusive).' },
  {
    name: 'q',
    description:
      'Search text, 2 to 100 characters after trimming: product code, product name (published, ' +
      'Market default locale) or seller public store name; % and _ are matched as typed.',
  },
] as const;

function ListQueries(): MethodDecorator {
  return (target, key, descriptor) => {
    for (const query of LIST_QUERIES) {
      ApiQuery({ required: false, ...query })(target, key, descriptor);
    }
  };
}

/**
 * The Diet review queue over HTTP (diet and allergen DA2, export and bulk approve DA3): list,
 * export and read the rows, approve or reject one, approve up to 50. Admin routes read the admin session (`@ReadsSession`), so decisions need the CSRF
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
    private readonly exportReviews: AdminDietReviewsExport,
    private readonly bulkApproveReviews: AdminDietReviewsBulkApprove,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the Diet review queue',
    description:
      'Needs catalog.product.view. `sort` (opened | decided), `direction` (asc default), `page` ' +
      '(1 to 20), `pageSize` (1 to 50) and `paging` (the Market "List paging" setting; `pages` ' +
      'gives `total`). Filters compose. `totalOpen` is the tab count, `sellers` the seller ' +
      'filter options. Codes and names only: no food value, never the note.',
  })
  @ListQueries()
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

  @Get('export')
  @ReadsSession()
  @ApiOperation({
    summary: 'Export the Diet review list as a file',
    description:
      'Needs catalog.product.view. The rows of the list for the same filters and sort, as csv ' +
      '(default) or xlsx: diet_review_id, status, reasons, product_id, product_code, ' +
      'product_name, scope, seller_id, store_name, opened_at, decided_at, reject_reason. Ids, ' +
      'codes and names only: never a food value or the note. At most 1,000 rows (more is ' +
      'batch.too-large). CSV: a text cell that starts with = + - @ gets a leading quote; XLSX ' +
      'cells are strings.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'sort', required: false, enum: ['opened', 'decided'] })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ListQueries()
  @ApiOkResponse({
    description:
      'text/csv; charset=utf-8 (diet-reviews-<date>.csv) or ' +
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet (.xlsx), as an attachment',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async download(
    @Call() context: CallContext,
    @Res() response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<void> {
    const result = await this.exportReviews.execute(context, query);
    const log = (outcome: string): void =>
      this.#logger.log({
        msg: 'catalog.admin-diet-reviews-export',
        outcome,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    if (!result.ok) {
      const error = refusalWith(DIET_REVIEW_STATUS, result.error, response, context);
      log((error.getResponse() as { code: string }).code);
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
      log('ok');
    } catch {
      log('stream-failed');
      response.destroy();
    }
  }

  @Post('bulk-approve')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Approve up to 50 rows of the Diet review list',
    description:
      'Needs catalog.product.approve; refused whole in a Login-as-Seller session. Each row runs ' +
      'the single approve in its own unit; a row that is not decidable now ' +
      '(diet-review.not-open, diet-review.not-found, conflict.stale, ' +
      'diet-review.own-submission) is skipped with its code. No note; no bulk reject.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: DietReviewsBulkApproveRequest })
  @ApiOkResponse({ type: DietReviewsBulkApproveDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large (details.max)' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async bulkApprove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<DietReviewsBulkApproveDto> {
    const input = closedBody(request, body, ['items']);
    let outcome: DietReviewsBulkApproveDto | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.bulkApproveReviews.execute(context, { items: input.items });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as DietReviewsBulkApproveDto)
        : refusalWith(DIET_REVIEW_STATUS, result.error, response, context);
    }
    return this.settle('catalog.admin-diet-reviews-bulk-approve', context, outcome);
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
